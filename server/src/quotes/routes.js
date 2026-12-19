const express = require('express');
const { createQuote, updateDraft, check, text, number, assumptions } = require('./model');
const store = require('./store');
const calc = require('./calc.mjs');
const gemini = require('../gemini/client');
const { toSearchContext } = require('../gemini/allowlist');

const router = express.Router();

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

async function loadOwnedQuote(req, res) {
  const quote = await store.get(req.params.id);
  if (!quote) {
    res.status(404).json({ error: 'Quote not found.' });
    return null;
  }
  if (quote.ownerUserId !== req.user.id) {
    res.status(403).json({ error: 'Not your quote.' });
    return null;
  }
  return quote;
}

router.post('/', asyncHandler(async (req,res) => {
  res.status(201).json(await store.save(createQuote(req.user.id)));
}));
router.get('/', asyncHandler(async (req,res) => res.json(await store.listByOwner(req.user.id))));
router.get('/settings', asyncHandler(async (req,res) => res.json({workers:await store.workers(req.user.id), live:!gemini.isUsingFixtures()})));
router.post('/workers', asyncHandler(async (req,res) => {
  const name = text(req.body.name,100);
  check(name,'Enter a worker name.');
  res.json(await store.saveWorker(req.user.id,name,number(req.body.dayRate,0.01)));
}));

router.put('/:id', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='draft','Reopen the quote first.',409);
  updateDraft(q,req.body,await store.workers(req.user.id));
  res.json(await store.save(q));
}));

router.post('/:id/reopen', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  q.status='draft';
  q.finalizedAt=null;
  res.json(await store.save(q));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  res.json(quote);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  await store.remove(quote.id);
  res.json({ ok: true });
}));

router.post('/:id/chat', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='draft','Reopen the quote first.',409);
  check(!gemini.isUsingFixtures(),'Configure GEMINI_API_KEY to enable the assistant.',503);
  const message = text(req.body.message,4000);
  check(message && q.jobType,'Enter the job description and a message.');
  const result = await gemini.runIntakeTurn({quote:q,userMessage:message,plan:req.body.plan===true});
  q.chatHistory.push({role:'user',text:message},{role:'model',text:result.reply});
  res.json({quote:await store.save(q),suggestion:result.suggestion});
}));

router.post('/:id/intake-chat', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='draft','Reopen the quote first.',409);
  check(!gemini.isUsingFixtures(),'Configure GEMINI_API_KEY to enable the assistant.',503);
  const message = text(req.body.message,4000);
  check(message,'Enter a message.');
  const knownWorkers = await store.workers(req.user.id);
  const result = await gemini.runFullIntakeTurn({quote:q,userMessage:message,knownWorkers});
  q.chatHistory.push({role:'user',text:message},{role:'model',text:result.reply});

  const ex = result.extracted;
  if (ex.customer) Object.assign(q.customer,ex.customer);
  if (ex.jobType) q.jobType = ex.jobType;
  if (ex.dimensions) q.dimensions = ex.dimensions;
  if (ex.baseDays != null) q.baseDays = ex.baseDays;
  if (ex.bufferDays != null) q.bufferDays = ex.bufferDays;
  if (ex.bufferNote) q.bufferNote = ex.bufferNote;

  for (const c of ex.crew || []) {
    const existing = knownWorkers.find(w=>w.name.toLowerCase()===c.name.toLowerCase());
    if (existing) {
      if (!q.crew.some(m=>m.id===existing.id)) q.crew.push({...existing});
    } else if (c.dayRate != null) {
      const created = await store.saveWorker(req.user.id,c.name,c.dayRate);
      if (!q.crew.some(m=>m.id===created.id)) q.crew.push(created);
    }
  }

  const newMaterials = [];
  for (const m of ex.materials || []) {
    if (q.materials.some(x=>x.name.toLowerCase()===m.name.toLowerCase())) continue;
    q.materials.push(m);
    newMaterials.push(m);
  }
  for (const m of newMaterials) {
    try {
      const context = toSearchContext(q,m.id);
      const priceResult = await gemini.searchMaterialPrice({...context,packSize:m.packSize});
      m.searchReport = priceResult.report || [];
      m.searchCandidates = priceResult.candidates;
      m.searchedAt = new Date().toISOString();
      if (m.priceStatus === 'unpriced') m.priceStatus = 'needs_confirmation';
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[intake] price search failed for ${m.name}:`,err);
    }
  }

  q.updatedAt = new Date().toISOString();
  res.json({quote:await store.save(q),reply:result.reply});
}));

router.post('/:id/materials/:materialId/search', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  const material = quote.materials.find((m) => m.id === req.params.materialId);
  if (!material) return res.status(404).json({ error: 'Material not found.' });

  check(quote.status==='draft','Reopen the quote first.',409);
  const context = toSearchContext(quote, material.id);
  check(!gemini.isUsingFixtures(),'Connect Gemini to search prices.',503);
  const result = await gemini.searchMaterialPrice({...context,packSize:material.packSize});
  material.searchReport = result.report || [];

  material.searchCandidates = result.candidates;
  material.searchedAt = new Date().toISOString();
  if (material.priceStatus === 'unpriced') material.priceStatus = 'needs_confirmation';
  quote.updatedAt = new Date().toISOString();
  await store.save(quote);

  res.json({ candidates: result.candidates, isFixture: result.isFixture, usingFixtures: gemini.isUsingFixtures() });
}));

router.post('/:id/materials/:materialId/confirm-price', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  if (quote.status === 'finalized') return res.status(409).json({ error: 'Quote is finalized.' });
  const material = quote.materials.find((m) => m.id === req.params.materialId);
  if (!material) return res.status(404).json({ error: 'Material not found.' });

  check(req.body.source==='manual','Confirm search prices through the quote editor.');
  material.unitPrice = number(req.body.unitPrice,0.01);
  material.priceStatus = 'confirmed';
  material.sourceUrl = null;
  material.sourceTitle = text(req.body.sourceTitle || 'Manually entered by owner');
  material.store = null;
  material.checkedAt = new Date().toISOString();
  quote.updatedAt = new Date().toISOString();
  await store.save(quote);
  res.json(material);
}));

router.patch('/:id/crew', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  if (quote.status === 'finalized') return res.status(409).json({ error: 'Quote is finalized.' });
  const { crew } = req.body || {};
  if (!Array.isArray(crew)) return res.status(400).json({ error: 'crew must be an array.' });
  const members = crew.map(c=>({name:text(c.name,100),dayRate:number(c.dayRate,0.01),days:number(c.days,0.01,7300)}));
  check(members.every(c=>c.name) && new Set(members.map(c=>c.name.toLowerCase())).size===members.length);
  quote.crew = await Promise.all(members.map(async c=>({...await store.saveWorker(req.user.id,c.name,c.dayRate),days:c.days})));
  if (members.length) {
    quote.baseDays = members[0].days;
    quote.bufferDays = 0;
  }
  await store.save(quote);
  res.json(quote.crew);
}));

router.patch('/:id/assumptions', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  if (quote.status === 'finalized') return res.status(409).json({ error: 'Quote is finalized.' });
  const { otherCosts, targetMarginPercent } = req.body || {};
  assumptions(quote, { otherCosts, targetMarginPercent });
  await store.save(quote);
  res.json({ otherCosts: quote.otherCosts, targetMarginPercent: quote.targetMarginPercent });
}));

router.get('/:id/totals', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  res.json(calc.computeTotals(quote));
}));

router.post('/:id/finalize', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  const { ready, errors } = calc.validateReadyToFinalize(quote);
  if (!quote.customer.name || !quote.jobType) errors.push('Enter the customer name and job scope.');
  if (!ready || errors.length) return res.status(409).json({ error: 'Quote is not ready to finalize.', errors });
  quote.status = 'finalized';
  quote.finalizedAt = new Date().toISOString();
  await store.save(quote);
  res.json(quote);
}));

router.get('/:id/customer-view', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  const totals = calc.computeTotals(quote);
  if (!totals.readyToFinalize.ready) {
    return res.status(409).json({ error: 'Quote is not ready for a customer view yet.', errors: totals.readyToFinalize.errors });
  }
  res.json({
    customer: quote.customer,
    jobType: quote.jobType,
    dimensions: quote.dimensions,
    materialPreferences: quote.materialPreferences,
    scopeSummary: quote.materials.map((m) => ({ name: m.name, quantityNeeded: m.quantityNeeded, unit: m.unit })),
    total: totals.preTaxQuote,
    generatedAt: new Date().toISOString(),
  });
}));

module.exports = router;
