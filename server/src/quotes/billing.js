const router = require('express').Router();
const {randomUUID} = require('node:crypto');
const PDFDocument = require('pdfkit');
const {pool} = require('../db');
const {check,text} = require('./model');
const invoices = require('./invoices');
const route = fn => (req,res,next)=>fn(req.user.id,req,res).catch(next);

function validateDate(date) {
  check(typeof date==='string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date),'Enter a valid date.');
}

router.get('/customers',route(async(owner,req,res)=>{
  const result=await pool.query("SELECT id,body FROM customers WHERE owner=$1 ORDER BY lower(body->>'name')",[owner]);
  res.json(result.rows.map(r=>({...r.body,directoryId:r.id})));
}));

router.post('/customers',route(async(owner,{body},res)=>{
  const customer={};
  for(const key of ['name','email','phone','address','billingAddress','notes']) customer[key]=text(body[key]??'');
  check(customer.name,'Enter a customer or company name.');
  check(!customer.email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(customer.email),'Check the email address.');
  const id=body.directoryId || randomUUID();
  const result=await pool.query(body.directoryId
    ? 'UPDATE customers SET body=$3,updated=now() WHERE owner=$1 AND id=$2'
    : 'INSERT INTO customers(owner,id,body) VALUES($1,$2,$3)',[owner,id,customer]);
  check(result.rowCount,'Customer not found.',404);
  res.json({...customer,directoryId:id});
}));

router.get('/',route(async(owner,req,res)=>{
  const [docs,events,quotes]=await Promise.all([
    pool.query('SELECT * FROM invoices WHERE owner=$1 ORDER BY "createdAt" DESC',[owner]),
    pool.query('SELECT id,invoice,cents::float8,date,method,reference,notes FROM invoice_payments WHERE owner=$1 ORDER BY date DESC,created DESC',[owner]),
    pool.query(`SELECT id,body->'customer' AS customer,body->>'jobType' AS job,body->'invoices' AS invoices
      FROM quotes WHERE owner=$1 ORDER BY updated DESC`,[owner])
  ]);
  const list=docs.rows.map(r=>({...invoices.fromRow(r),deposit:r.body.paid||0}));
  for(const q of quotes.rows) {
    for(const i of q.invoices||[]) list.push({...i,legacy:true,id:'legacy_'+i.number,invoiceNumber:i.number,
      quoteId:q.id,issuedAt:i.generatedAt,status:'issued',totalAmount:Math.round((i.total+i.tax)*100)/100,deposit:i.paid});
    delete q.invoices;
  }
  res.json({list,events:events.rows,quotes:quotes.rows});
}));

// A conditional UPDATE takes the invoice row lock. The ledger insert and the
// balance check commit together, including rollback on duplicate request IDs.
router.post('/:id/payment',route(async(owner,{params,body},res)=>{
  const {amount,date,id}=body;
  const cents=Math.round(amount*100);
  check(Number.isSafeInteger(cents)&&cents>0&&amount===cents/100,'Enter a positive payment in cents or dollars.');
  check(/^[a-f0-9-]{36}$/.test(id),'Missing payment ID.');
  validateDate(date);
  check(date<=new Date().toISOString().slice(0,10),'Payments cannot be in the future.');
  const method=text(body.method,60);
  check(method,'Choose a payment method.');
  const result=await pool.query(`WITH accepted AS (
      UPDATE invoices SET posted=posted+$3 WHERE owner=$1 AND id=$2 AND status='issued'
        AND posted+$3 <= round("totalAmount"::numeric*100)-round(coalesce((body->>'paid')::numeric,0)*100)
      RETURNING owner,id
    ) INSERT INTO invoice_payments(owner,invoice,cents,id,date,method,reference,notes)
    SELECT owner,id,$3,$4,$5,$6,$7,$8 FROM accepted RETURNING id`,
    [owner,params.id,cents,id,date,method,text(body.reference??''),text(body.notes??'')]);
  check(result.rowCount,'Refresh invoices. Payment exceeds the balance or invoice is not open.',409);
  res.json({id});
}));

router.post('/:id/void',route(async(owner,{params},res)=>{
  const result=await pool.query(`UPDATE invoices SET status='void' WHERE owner=$1 AND id=$2
    AND status='issued' AND posted=0 AND coalesce((body->>'paid')::numeric,0)=0 AND export IS NULL`,[owner,params.id]);
  check(result.rowCount,'Only unpaid, unexported invoices can be voided.',409);
  res.json({ok:true});
}));

router.post('/:id/copy',route(async(owner,{params},res)=>{
  const {rows}=await pool.query('SELECT * FROM invoices WHERE owner=$1 AND id=$2',[owner,params.id]);
  const r=rows[0];
  check(r,'Invoice not found.',404);
  check(!r.export,'This revision is reserved for FreshBooks.',409);
  const body={...r.body,paid:0,balance:r.totalAmount,dueDate:'',generatedAt:new Date().toISOString()};
  res.json(await invoices.createDraft(owner,r.quoteId,r.quoteRevision,body,r.totalAmount));
}));

router.get('/:id/receipt/:payment',route(async(owner,{params},res)=>{
  const i=await invoices.get(owner,params.id);
  check(i?.status==='issued','Invoice not found.',404);
  const p=params.payment==='deposit' ? {date:i.issuedAt.slice(0,10),method:'Credit recorded at issue',
    cents:Math.round((await pool.query("SELECT body->>'paid' AS deposit FROM invoices WHERE owner=$1 AND id=$2",[owner,i.id])).rows[0].deposit*100)}
    : (await pool.query('SELECT * FROM invoice_payments WHERE owner=$1 AND invoice=$2 AND id=$3',[owner,i.id,params.payment])).rows[0];
  check(p?.cents>0,'Payment not found.',404);
  const doc=new PDFDocument();
  res.attachment('receipt-'+i.invoiceNumber+'-'+params.payment+'.pdf');
  doc.pipe(res);
  doc.fontSize(22).text(i.businessProfile.businessName).moveDown().text('Payment receipt').moveDown()
    .fontSize(13).text('Invoice '+i.invoiceNumber).text(i.customer.name).text(i.jobType).moveDown()
    .text(p.date+' · '+p.method).text(p.reference||'').moveDown().fontSize(18)
    .text('Received $'+(p.cents/100).toFixed(2)).fontSize(12).text('Current balance $'+i.balance.toFixed(2));
  doc.end();
}));

module.exports={router,validateDate};
