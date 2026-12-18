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

function loadOwnedQuote(req, res) {
  const quote = store.get(req.params.id);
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

router.post('/', (req,res) => {
  res.status(201).json(store.save(createQuote(req.user.id)));
});
router.get('/', (req,res) => res.json(store.listByOwner(req.user.id)));
router.get('/settings', (req,res) => res.json({workers:store.workers(req.user.id), live:!gemini.isUsingFixtures()}));
router.post('/workers', (req,res) => {
  const name = text(req.body.name,100);
  check(name,'Enter a worker name.');
  res.json(store.saveWorker(req.user.id,name,number(req.body.dayRate,0.01)));
});

router.put('/:id', (req,res) => {
  const q = loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='draft','Reopen the quote first.',409);
  updateDraft(q,req.body,store.workers(req.user.id));
  res.json(store.save(q));
});

router.post('/:id/reopen', (req,res) => {
  const q = loadOwnedQuote(req,res);
  if (!q) return;
  q.status='draft';
  q.finalizedAt=null;
  res.json(store.save(q));
});

router.get('/:id', (req, res) => {
  const quote = loadOwnedQuote(req, res);
  if (!quote) return;
  res.json(quote);
});

router.delete('/:id', (req, res) => {
  const quote = loadOwnedQuote(req, res);
  if (!quote) return;
  store.remove(quote.id);
  res.json({ ok: true });
});

router.post('/:id/chat', asyncHandler(async (req,res) => {
  const q = loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='draft','Reopen the quote first.',409);
  check(!gemini.isUsingFixtures(),'Configure GEMINI_API_KEY to enable the assistant.',503);
  const message = text(req.body.message,4000);
  check(message && q.jobType,'Enter the job description and a message.');
  const result = await gemini.runIntakeTurn({quote:q,userMessage:message,plan:req.body.plan===true});
  q.chatHistory.push({role:'user',text:message},{role:'model',text:result.reply});
  res.json({quote:store.save(q),suggestion:result.suggestion});
}));

router.post('/:id/materials/:materialId/search', asyncHandler(async (req, res) => {
  const quote = loadOwnedQuote(req, res);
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
  store.save(quote);

  res.json({ candidates: result.candidates, isFixture: result.isFixture, usingFixtures: gemini.isUsingFixtures() });
}));

router.post('/:id/materials/:materialId/confirm-price', (req, res) => {
  const quote = loadOwnedQuote(req, res);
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
  store.save(quote);
  res.json(material);
});

router.patch('/:id/crew', (req, res) => {
  const quote = loadOwnedQuote(req, res);
  if (!quote) return;
  if (quote.status === 'finalized') return res.status(409).json({ error: 'Quote is finalized.' });
  const { crew } = req.body || {};
  if (!Array.isArray(crew)) return res.status(400).json({ error: 'crew must be an array.' });
  const members = crew.map(c=>({name:text(c.name,100),dayRate:number(c.dayRate,0.01),days:number(c.days,0.01,7300)}));
  check(members.every(c=>c.name) && new Set(members.map(c=>c.name.toLowerCase())).size===members.length);
  quote.crew = members.map(c=>({...store.saveWorker(req.user.id,c.name,c.dayRate),days:c.days}));
  if (members.length) {
    quote.baseDays = members[0].days;
    quote.bufferDays = 0;
  }
  store.save(quote);
  res.json(quote.crew);
});

router.patch('/:id/assumptions', (req, res) => {
  const quote = loadOwnedQuote(req, res);
  if (!quote) return;
  if (quote.status === 'finalized') return res.status(409).json({ error: 'Quote is finalized.' });
  const { otherCosts, targetMarginPercent } = req.body || {};
  assumptions(quote, { otherCosts, targetMarginPercent });
  store.save(quote);
  res.json({ otherCosts: quote.otherCosts, targetMarginPercent: quote.targetMarginPercent });
});

router.get('/:id/totals', (req, res) => {
  const quote = loadOwnedQuote(req, res);
  if (!quote) return;
  res.json(calc.computeTotals(quote));
});

router.post('/:id/finalize', (req, res) => {
  const quote = loadOwnedQuote(req, res);
  if (!quote) return;
  const { ready, errors } = calc.validateReadyToFinalize(quote);
  if (!quote.customer.name || !quote.jobType) errors.push('Enter the customer name and job scope.');
  if (!ready || errors.length) return res.status(409).json({ error: 'Quote is not ready to finalize.', errors });
  quote.status = 'finalized';
  quote.finalizedAt = new Date().toISOString();
  store.save(quote);
  res.json(quote);
});

router.get('/:id/customer-view', (req, res) => {
  const quote = loadOwnedQuote(req, res);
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
});

module.exports = router;
