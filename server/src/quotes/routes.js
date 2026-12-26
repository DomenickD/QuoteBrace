const express = require('express');
const { blankMaterial,validateMaterial,updateDraft, check, text, number, assumptions } = require('./model');
const store = require('./store');
const workshop = require('./workshop');
const invoices = require('./invoices');
const { renderInvoicePdf } = require('./pdf');
const calc = require('./calc.mjs');
const gemini = require('../gemini/client');
const {choices,key,quoteConcreteBreakdown} = require('./estimate.mjs');
const {extras,suggest,measuredJob}=require('./autofill');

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
  res.status(201).json(await store.save(await workshop.start(req.user.id,text(req.body?.template||'',100))));
}));
router.get('/', asyncHandler(async (req,res) => res.json(await store.listByOwner(req.user.id))));
router.get('/settings', asyncHandler(async (req,res) => res.json({workers:await store.workers(req.user.id), ...await workshop.tools(req.user.id), live:!gemini.isUsingFixtures()})));
const PAY_TYPES = ['daily','hourly','weekly'];
router.post('/workers', asyncHandler(async (req,res) => {
  const name = text(req.body.name,100);
  check(name,'Enter a worker name.');
  const payType = PAY_TYPES.includes(req.body.payType) ? req.body.payType : 'daily';
  const hoursPerDay = number(req.body.hoursPerDay ?? 8,0.01,24);
  res.json(await store.saveWorker(req.user.id,name,number(req.body.dayRate,0.01),payType,hoursPerDay));
}));

router.post('/prices',asyncHandler(async(req,res)=>{
  res.json(await workshop.recordPrices(req.user.id,req.body.rows));
}));
router.post('/preferences',asyncHandler(async(req,res)=>{
  const prefs=workshop.preferences(req.body);
  await workshop.put(req.user.id,'prefs','defaults',prefs);
  res.json(prefs);
}));
router.get('/invoice-theme-preview/:theme',(req,res)=>{
  const theme=req.params.theme;
  if(!Object.hasOwn(require('./invoice-themes.json'),theme)) return res.status(404).json({error:'Theme not found.'});
  res.type('pdf').set('Content-Disposition','inline; filename="sample-invoice.pdf"');
  renderInvoicePdf({
    businessProfile:{businessName:'Oak Street Handyman',address:'42 Oak Street',phone:'(555) 010-0118',invoiceTheme:theme},
    customer:{name:'Taylor Morgan',address:'18 Pine Street'},
    invoiceNumber:'SAMPLE-001',status:'issued',issuedAt:'2026-01-15',dueDate:'2026-02-14',
    jobType:'Fence repair',
    scopeSummary:[
      {name:'Replace damaged fence boards',quantityNeeded:6,unit:'boards',amount:360},
      {name:'Replace gate hardware',quantityNeeded:1,unit:'set',amount:140}
    ],
    total:500,paid:100,balance:400,terms:'Thank you for your business. Please include the invoice number with payment.'
  }).pipe(res);
});
router.post('/business-profile',asyncHandler(async(req,res)=>{
  const profile=workshop.businessProfile(req.body);
  await workshop.put(req.user.id,'profile','business',profile);
  res.json(profile);
}));
router.post('/:id/template',asyncHandler(async(req,res)=>{
  const q=await loadOwnedQuote(req,res);
  if(!q) return;
  const name=text(req.body.name,100);
  check(name&&q.jobType,'Enter a template name and scope.');
  await workshop.put(req.user.id,'template',name,workshop.template(q));
  res.json({name});
}));
router.post('/:id/copy',asyncHandler(async(req,res)=>{
  const q=await loadOwnedQuote(req,res);
  if(q) res.status(201).json(await store.save(await workshop.start(req.user.id,'',q)));
}));
router.post('/:id/job',asyncHandler(async(req,res)=>{
  const q=await loadOwnedQuote(req,res);
  if(!q) return;
  check(q.status==='finalized'&&req.body.version===q.version,'Open the latest finalized quote.',409);
  const prices=workshop.ledger(q,req.body);
  res.json(await store.save(q,prices));
}));
router.post('/:id/photo',asyncHandler(async(req,res)=>{
  const q=await loadOwnedQuote(req,res);
  if(!q) return;
  const {image,kind}=req.body;
  check((kind==='site'&&q.status==='draft')||(kind==='receipt'&&q.status==='finalized'));
  check(!gemini.isUsingFixtures(),'Connect Gemini before scanning.',503);
  check(typeof image==='string'&&image.startsWith('/9j/')&&image.length<460000&&/^[a-zA-Z0-9+/=]+$/.test(image),'Choose a smaller JPEG.');
  res.json(await gemini.photo(kind,image));
}));

router.put('/:id', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='draft','Reopen the quote first.',409);
  const old=new Map(q.materials.map(m=>[m.id,m.checkedAt]));
  if(req.body.customer?.directoryId) {
    check((await require('../db').pool.query('SELECT id FROM customers WHERE owner=$1 AND id=$2',
      [req.user.id,req.body.customer.directoryId])).rowCount,'Choose a saved customer.');
  }
  updateDraft(q,req.body,await store.workers(req.user.id),await workshop.catalog(req.user.id));
  const prices=q.materials.filter(m=>m.unitPrice&&m.priceStatus==='confirmed'&&!m.starterPrice&&!m.priceId&&m.checkedAt!==old.get(m.id))
    .map(m=>workshop.price(m,q.preferredStore,m.checkedAt,'Confirmed'));
  res.json(await store.save(q,prices));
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
  const hasInvoices = quote.invoices?.length || (await invoices.listForQuote(req.user.id, quote.id)).length;
  check(!hasInvoices,'Quotes with invoices cannot be deleted.',409);
  check(req.body?.version===quote.version,'This quote changed. Reload before deleting.',409);
  await store.remove(quote);
  res.json({ ok: true });
}));

router.post('/:id/chat', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='draft','Reopen the quote first.',409);
  check(!gemini.isUsingFixtures(),'Configure GEMINI_API_KEY to enable the assistant.',503);
  const message = text(req.body.message,4000);
  check(message,'Enter a message.');
  const result = await gemini.runIntakeTurn({quote:q,userMessage:message,plan:req.body.plan===true});
  if(result.suggestion.materials?.length){
    const tools=await workshop.tools(req.user.id);
    const seen=new Set(q.materials.map(key));
    result.suggestion.materials=result.suggestion.materials.filter(m=>{
      if(seen.has(key(m)))return false;
      seen.add(key(m));return true;
    }).map(m=>suggest(m,tools,q.preferredStore));
  }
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
  // Tabs opened before versioned intake omit version. Only a newly inserted
  // quote is safe to accept this way. store.save still checks concurrent edits.
  if (req.body.version === undefined) {
    check(q.version===1,'This tab is out of date. Copy your message and refresh QuoteBrace before continuing.',409);
  } else {
    check(req.body.version===q.version,'Quote changed. Reopen it before continuing.',409);
  }
  const knownWorkers = await store.workers(req.user.id);
  const tools=await workshop.tools(req.user.id);
  const result = await gemini.runFullIntakeTurn({quote:q,userMessage:message,knownWorkers,preferences:tools.prefs});
  q.chatHistory.push({role:'user',text:message},{role:'model',text:result.reply});

  const ex = result.extracted;
  if (ex.measurements) q.measurements=ex.measurements;
  else if ((ex.jobType && ex.jobType!==q.jobType)||(ex.dimensions && ex.dimensions!==q.dimensions)) delete q.measurements;
  if (ex.customer) {
    if(q.customer.directoryId && ['email','name'].some(k=>ex.customer[k]&&ex.customer[k]!==q.customer[k])) {
      delete q.customer.directoryId;
      delete q.customer.billingAddress;
    }
    Object.assign(q.customer,ex.customer);
  }
  if (ex.jobType) q.jobType = ex.jobType;
  if (ex.dimensions) q.dimensions = ex.dimensions;
  if (ex.baseDays != null) q.baseDays = ex.baseDays;
  if (ex.bufferDays != null) q.bufferDays = ex.bufferDays;
  if (ex.bufferNote) q.bufferNote = ex.bufferNote;

  for (const c of ex.crew || []) {
    let existing=knownWorkers.find(w=>w.name.toLowerCase()===c.name.toLowerCase());
    if(!existing&&c.dayRate!=null){
      existing=await store.saveWorker(req.user.id,c.name,c.dayRate,c.payType||'daily',8);
      knownWorkers.push(existing);
    }
    if(!existing)continue;
    let member=q.crew.find(w=>w.id===existing.id);
    if(!member){
      member={...existing};
      q.crew.push(member);
    }
    if(c.dayRate!=null)Object.assign(member,{dayRate:c.dayRate,payType:c.payType||'daily'});
    if(member.payType==='hourly'&&c.hoursMode==='job'){
      member.hoursMode='job';
      member.totalHours=c.totalHours??member.totalHours??null;
    }else if(c.hoursMode==='daily'||member.payType!=='hourly'){
      Object.assign(member,{hoursMode:'daily',totalHours:null,hoursPerDay:c.hoursPerDay??8});
    }
  }

  const newMaterials = [];
  const append=m=>{
    if(q.materials.some(old=>key(old)===key(m)))return;
    const line=suggest(m,tools,q.preferredStore);
    q.materials.push(line);
    newMaterials.push(line);
  };
  let additions=ex.materials||[];
  if(ex.measurements){
    const {lines,calculation}=measuredJob(ex.measurements,q.calculation,tools,q.preferredStore);
    check(lines.length,'Check the measurements before calculating supplies.');
    additions=extras(additions,lines);
    const changed=['job','length','width','waste'].some(k=>calculation[k]!==q.calculation?.[k])||
      Object.keys(calculation.values).some(k=>calculation.values[k]!==q.calculation?.values[k]);
    q.calculation=calculation;
    if(changed){
      // A dimension change can also replace a pack (e.g. joist length).
      // Keep user-entered and approved lines, retire superseded pending calculator rows.
      const currentKeys=new Set(lines.map(key));
      q.materials=q.materials.filter(m=>m.calculatedFor!==calculation.job||
        m.priceStatus==='confirmed'||currentKeys.has(key(m)));
    }
    if(changed) for(const line of lines){
      const old=q.materials.find(m=>key(m)===key(line));
      if(old?.calculatedFor===calculation.job){
        if(old.quantityNeeded!==line.quantityNeeded||old.wastePercent!==line.wastePercent){
          Object.assign(old,line);
          if(old.unitPrice)old.priceStatus='needs_confirmation';
        }
      }else if(!old){
        append(validateMaterial(blankMaterial({...line,calculatedFor:calculation.job})));
      }
    }
  }
  for (const m of additions) append(m);
  check(q.materials.length<=100,'Too many materials. Limit the quote to 100 lines.');
  for (const worker of q.crew) worker.days = q.baseDays==null ? null : q.baseDays+q.bufferDays;
  res.json({quote:await store.save(q),reply:result.reply,newMaterials:newMaterials.map(m=>m.id)});
}));

router.post('/:id/materials/:materialId/search', asyncHandler(async (req, res) => {
  const quote = await loadOwnedQuote(req, res);
  if (!quote) return;
  const material = quote.materials.find((m) => m.id === req.params.materialId);
  if (!material) return res.status(404).json({ error: 'Material not found.' });

  check(quote.status==='draft','Reopen the quote first.',409);
  // Compatibility for already-open tabs. No network requests or quote mutations.
  const {catalog,prefs}=await workshop.tools(req.user.id);
  res.json({candidates:choices(material,catalog,prefs,quote.preferredStore),source:'catalog'});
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
  material.starterPrice=false;material.priceId=null;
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
  const members = crew.map(c=>({name:text(c.name,100),dayRate:number(c.dayRate,0.01),days:number(c.days,0.01,7300),
    payType:PAY_TYPES.includes(c.payType)?c.payType:'daily',hoursPerDay:number(c.hoursPerDay ?? 8,0.01,24),
    totalHours:c.payType==='hourly'&&c.totalHours!=null?number(c.totalHours,0.01,7300*24):null}));
  check(members.every(c=>c.name) && new Set(members.map(c=>c.name.toLowerCase())).size===members.length);
  quote.crew = await Promise.all(members.map(async c=>
    ({...await store.saveWorker(req.user.id,c.name,c.dayRate,c.payType,c.hoursPerDay),days:c.days,totalHours:c.totalHours,hoursMode:c.totalHours==null?'daily':'job'})));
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
  check(quote.status==='draft','Already finalized.',409);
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
  const concreteBreakdown=quoteConcreteBreakdown(quote);
  res.json({...customerDocument(quote,totals),...(concreteBreakdown&&{concreteBreakdown})});
}));

function customerDocument(quote,totals) {
  return {
    customer: quote.customer, jobType:quote.jobType, dimensions:quote.dimensions,
    materialPreferences:quote.materialPreferences,
    scopeSummary: quote.materials.map(({name,quantityNeeded,unit})=>({name,quantityNeeded,unit})),
    total:totals.preTaxQuote, generatedAt:new Date().toISOString()
  };
}

const { invoiceBody } = invoices;

router.post('/:id/invoices', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  check(q.status==='finalized' && req.body.version===q.version,'Open the latest finalized quote first.',409);
  const totals = calc.computeTotals(q);
  check(totals.readyToFinalize.ready,'Review the quote before invoicing.',409);
  check(!(q.invoices||[]).some(i=>i.finalizedAt===q.finalizedAt),'Already invoiced.',409);
  const existing = await invoices.listForQuote(req.user.id, q.id);
  check(!existing.some(i=>(i.status==='issued'||i.integration) && i.quoteRevision===String(q.finalizedAt)),'Already invoiced.',409);
  const profile = (await workshop.tools(req.user.id)).profile || {};
  const doc = customerDocument(q,totals);
  const due = new Date();
  due.setUTCDate(due.getUTCDate()+30);
  doc.dueDate = due.toISOString().slice(0,10);
  const amounts = calc.allocateAmounts(q.materials.map(m=>calc.materialLineTotal(m).lineTotal), totals.preTaxQuote);
  doc.scopeSummary = doc.scopeSummary.map((line,i)=>({...line,amount:amounts[i]}));
  const body = {...doc, tax:0, paid:0, balance:totals.preTaxQuote, terms:profile.defaultTerms||'', businessProfile:profile};
  const created = await invoices.createDraft(req.user.id, q.id, String(q.finalizedAt), body, totals.preTaxQuote);
  res.status(201).json(created);
}));

// Pre-migration quotes still carry invoices embedded in their own JSONB body.
// Synthesize read-only records in the new shape so they stay visible/downloadable
// without a backfill; tagged legacy:true so the client hides Edit/Issue actions.
function legacyInvoicesFor(q) {
  return (q.invoices||[]).map(i => ({
    id:'legacy_'+i.number, quoteId:q.id, quoteRevision:i.finalizedAt, invoiceNumber:i.number,
    status:'issued', totalAmount:calc.round2(i.total+i.tax), createdAt:i.generatedAt, issuedAt:i.generatedAt,
    legacy:true, customer:i.customer, jobType:i.jobType, dimensions:i.dimensions,
    scopeSummary:i.scopeSummary, total:i.total, tax:i.tax, paid:i.paid, balance:i.balance, terms:i.terms,
    businessProfile:{businessName:i.issuer}, generatedAt:i.generatedAt,
  }));
}

router.get('/:id/invoices', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  const list = await invoices.listForQuote(req.user.id, q.id);
  res.json(list.length ? list : legacyInvoicesFor(q));
}));

router.get('/:id/invoices/:invoiceId', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  const invoice = await invoices.get(req.user.id, req.params.invoiceId);
  if (!invoice || invoice.quoteId!==q.id) return res.status(404).json({ error: 'Invoice not found.' });
  res.json(invoice);
}));

router.patch('/:id/invoices/:invoiceId', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  const invoice = await invoices.get(req.user.id, req.params.invoiceId);
  if (!invoice || invoice.quoteId!==q.id) return res.status(404).json({ error: 'Invoice not found.' });
  check(invoice.status==='draft','Only draft invoices can be edited.',409);
  const tax = number(req.body.tax,0);
  const total = calc.round2(invoice.total + tax);
  const paid = number(req.body.paid,0,total);
  check(tax===calc.round2(tax) && paid===calc.round2(paid),'Enter amounts to the nearest cent.');
  const terms = text(req.body.terms || '',500);
  const dueDate = req.body.dueDate ?? invoice.dueDate ?? '';
  if(dueDate!=='') require('./billing').validateDate(dueDate);
  const body = {...invoiceBody(invoice), ...(dueDate || invoice.dueDate ? {dueDate} : {}), tax, paid, terms, balance:calc.round2(total-paid)};
  res.json(await invoices.updateDraft(req.user.id, invoice.id, body, total));
}));

router.post('/:id/invoices/:invoiceId/issue', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  const invoice = await invoices.get(req.user.id, req.params.invoiceId);
  if (!invoice || invoice.quoteId!==q.id) return res.status(404).json({ error: 'Invoice not found.' });
  check(invoice.status==='draft','Already issued.',409);
  check(invoice.businessProfile?.businessName,'Set your business name in Settings before issuing.');
  res.status(201).json(await invoices.issue(req.user.id, invoice.id, invoiceBody(invoice), invoice.totalAmount));
}));

router.delete('/:id/invoices/:invoiceId', asyncHandler(async (req,res) => {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  const invoice = await invoices.get(req.user.id, req.params.invoiceId);
  if (!invoice || invoice.quoteId!==q.id) return res.status(404).json({ error: 'Invoice not found.' });
  await invoices.removeDraft(req.user.id, invoice.id);
  res.json({ ok: true });
}));

async function loadInvoiceDocument(req,res) {
  const q = await loadOwnedQuote(req,res);
  if (!q) return;
  let invoice = await invoices.get(req.user.id, req.params.invoiceId);
  if (invoice && invoice.quoteId!==q.id) invoice = null;
  if (!invoice) invoice = legacyInvoicesFor(q).find(i=>i.id===req.params.invoiceId) || null;
  if (!invoice) {
    res.status(404).json({error:'Invoice not found.'});
    return;
  }
  return invoice;
}

router.post('/:id/invoices/:invoiceId/gmail-draft', asyncHandler(async (req,res) => {
  const invoice = await loadInvoiceDocument(req,res);
  if (!invoice) return;
  const gmail = require('../gmail');
  res.status(201).json(await gmail.createDraft(req.user.id, invoice, req.body));
}));

router.get('/:id/invoices/:invoiceId/pdf', asyncHandler(async (req,res) => {
  const invoice = await loadInvoiceDocument(req,res);
  if (!invoice) return;
  const filename = (invoice.invoiceNumber || 'draft-invoice').replace(/[^a-zA-Z0-9.-]/g,'_') + '.pdf';
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="${filename}"`,
    'Cache-Control': 'private, no-store',
  });
  renderInvoicePdf(invoice).pipe(res);
}));

module.exports = router;
