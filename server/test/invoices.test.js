const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

delete process.env.DATABASE_URL;
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'quotebrace-invoices-test-'));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.SESSION_SECRET = 'test-secret-do-not-use-in-prod';
process.env.SEED_USERNAME = 'invoiceowner';
process.env.SEED_PASSWORD = 'testpass123';
process.env.NODE_ENV = 'test';
delete process.env.GEMINI_API_KEY;

require('../../e2e/database');
const mock=require('../../e2e/freshbooks');
const { createApp } = require('../src/app');
const { ensureSeedUser, createUser } = require('../src/auth/users');
const { pool, migrate } = require('../src/db');
const { blankMaterial } = require('../src/quotes/model');

let server;
let baseUrl;
let cookie;

async function authedFetch(urlPath, options = {}) {
  const finished = new Promise(resolve => server.prependOnceListener('request', (_, res) => res.once('finish', resolve)));
  const response = await fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers: { 'content-type': 'application/json', cookie, ...(options.headers || {}) },
  });
  await finished;
  return response;
}

async function request(urlPath, body = {}, method = 'POST', status = 200) {
  const options = { method };
  if (method !== 'GET') options.body = JSON.stringify(body);
  const response = await authedFetch('/api/quotes' + urlPath, options);
  assert.equal(response.status, status);
  return response.json();
}

async function readyQuote() {
  const q = await request('', {}, 'POST', 201);
  const path_ = '/' + q.id;
  Object.assign(q, {
    customer: { name: 'Jordan', address: '5 Oak St', phone: '555', email: 'jordan@example.com' },
    jobType: 'Fence repair', baseDays: 1, bufferDays: 0,
    crew: [await request('/workers', { name: 'Sam', dayRate: 400 })],
    materials: [blankMaterial({ name: 'Posts', unitPrice: 25 })],
  });
  await request(path_, q, 'PUT');
  const finalized = await request(path_ + '/finalize');
  return { id: q.id, path: path_, finalized };
}

before(async () => {
  await migrate();
  await ensureSeedUser();
  const app = createApp();
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'invoiceowner', password: 'testpass123' }),
  });
  assert.equal(loginRes.status, 200);
  cookie = loginRes.headers.get('set-cookie').split(';')[0];
  await request('/business-profile', { businessName: 'Acme Handyman' });
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  await pool.end();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('draft create -> edit -> issue assigns a sequential number; duplicate issue is rejected', async () => {
  const { path: p, finalized } = await readyQuote();
  const draft = await request(p + '/invoices', { version: finalized.version }, 'POST', 201);
  assert.equal(draft.status, 'draft');
  assert.equal(draft.invoiceNumber, null);

  const edited = await request(p + '/invoices/' + draft.id, { tax: 10, paid: 0, terms: 'Net 15' }, 'PATCH');
  assert.equal(edited.tax, 10);
  assert.equal(edited.terms, 'Net 15');

  const issued = await request(p + '/invoices/' + draft.id + '/issue', {}, 'POST', 201);
  assert.equal(issued.status, 'issued');
  const year = new Date().getFullYear();
  assert.equal(issued.invoiceNumber, `INV-${year}-0001`);

  // Already issued: editing or re-issuing the same draft is rejected.
  await request(p + '/invoices/' + draft.id, { tax: 0, paid: 0, terms: '' }, 'PATCH', 409);
  await request(p + '/invoices/' + draft.id + '/issue', {}, 'POST', 409);
  // Already invoiced for this revision: a second draft for the same finalized revision is rejected.
  await request(p + '/invoices', { version: finalized.version }, 'POST', 409);
});

test('a second quote for the same owner continues the same yearly sequence', async () => {
  const { path: p, finalized } = await readyQuote();
  const draft = await request(p + '/invoices', { version: finalized.version }, 'POST', 201);
  const issued = await request(p + '/invoices/' + draft.id + '/issue', {}, 'POST', 201);
  const year = new Date().getFullYear();
  assert.equal(issued.invoiceNumber, `INV-${year}-0002`);
});

test('a different owner starts their own sequence at 0001', async () => {
  const owner = await createUser('secondowner', 'testpassword', 'Second');
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'secondowner', password: 'testpassword' }),
  });
  const otherCookie = loginRes.headers.get('set-cookie').split(';')[0];
  async function otherRequest(urlPath, body = {}, method = 'POST', status = 200) {
    const options = { method, headers: { 'content-type': 'application/json', cookie: otherCookie } };
    if (method !== 'GET') options.body = JSON.stringify(body);
    const res = await fetch(`${baseUrl}/api/quotes${urlPath}`, options);
    assert.equal(res.status, status);
    return res.json();
  }
  await otherRequest('/business-profile', { businessName: 'Other Co' });
  const q = await otherRequest('', {}, 'POST', 201);
  Object.assign(q, { customer: { name: 'Robin', address: '', phone: '', email: '' }, jobType: 'Paint',
    baseDays: 1, bufferDays: 0, crew: [await otherRequest('/workers', { name: 'Robin', dayRate: 200 })],
    materials: [blankMaterial({ name: 'Paint', unitPrice: 30 })] });
  await otherRequest('/' + q.id, q, 'PUT');
  const finalized = await otherRequest('/' + q.id + '/finalize');
  const draft = await otherRequest('/' + q.id + '/invoices', { version: finalized.version }, 'POST', 201);
  const issued = await otherRequest('/' + q.id + '/invoices/' + draft.id + '/issue', {}, 'POST', 201);
  const year = new Date().getFullYear();
  assert.equal(issued.invoiceNumber, `INV-${year}-0001`);
  assert.equal(owner.id, (await otherRequest('/' + q.id, {}, 'GET')).ownerUserId);
});

test('deleting a draft is allowed; deleting an issued invoice is not', async () => {
  const { path: p, finalized } = await readyQuote();
  const draft = await request(p + '/invoices', { version: finalized.version }, 'POST', 201);
  await request(p + '/invoices/' + draft.id, {}, 'DELETE');
  assert.deepEqual(await request(p + '/invoices', {}, 'GET'), []);

  const draft2 = await request(p + '/invoices', { version: finalized.version }, 'POST', 201);
  const issued = await request(p + '/invoices/' + draft2.id + '/issue', {}, 'POST', 201);
  await request(p + '/invoices/' + issued.id, {}, 'DELETE', 409);
});

test('quotes with an issued invoice cannot be deleted', async () => {
  const { id, path: p, finalized } = await readyQuote();
  const draft = await request(p + '/invoices', { version: finalized.version }, 'POST', 201);
  await request(p + '/invoices/' + draft.id + '/issue', {}, 'POST', 201);
  const quote = await request(p, {}, 'GET');
  await request(p, { version: quote.version }, 'DELETE', 409);
  assert.equal(id, quote.id);
});

test('the PDF endpoint returns a real application/pdf document for drafts and issued invoices', async () => {
  const { path: p, finalized } = await readyQuote();
  const draft = await request(p + '/invoices', { version: finalized.version }, 'POST', 201);
  const draftPdf = await authedFetch('/api/quotes' + p + '/invoices/' + draft.id + '/pdf');
  assert.equal(draftPdf.status, 200);
  assert.equal(draftPdf.headers.get('content-type'), 'application/pdf');
  const draftBytes = Buffer.from(await draftPdf.arrayBuffer());
  assert.ok(draftBytes.length > 100);
  assert.equal(draftBytes.subarray(0, 5).toString(), '%PDF-');

  const issued = await request(p + '/invoices/' + draft.id + '/issue', {}, 'POST', 201);
  const issuedPdf = await authedFetch('/api/quotes' + p + '/invoices/' + issued.id + '/pdf');
  assert.equal(issuedPdf.status, 200);
  assert.equal(issuedPdf.headers.get('content-type'), 'application/pdf');
});

test('business profile is sanitized, persisted and isolated per account', async () => {
  const saved = await request('/business-profile', { businessName: '  Acme Handyman  ', phone: '555-0100', defaultTerms: 'Due in 15 days' });
  assert.equal(saved.businessName, 'Acme Handyman');
  const settings = await request('/settings', {}, 'GET');
  assert.equal(settings.profile.businessName, 'Acme Handyman');
  assert.equal(settings.profile.defaultTerms, 'Due in 15 days');

  const other = await createUser('profileowner', 'testpassword', 'Other');
  const workshop = require('../src/quotes/workshop');
  const theirs = await workshop.tools(other.id);
  assert.deepEqual(theirs.profile, {});
});

async function post(path,data={},expected=200) {
  const r=await authedFetch('/api'+path,{method:'POST',body:JSON.stringify(data)});
  const json=await r.json();
  assert.equal(r.status,expected,JSON.stringify(json));
  return json;
}
async function makeDraft(){
  const {path,finalized}=await readyQuote();
  const draft=await request(path+'/invoices',{version:finalized.version},'POST',201);
  return {draft,url:path+'/invoices/'+draft.id};
}

test('payment journal preserves the invoice and prevents replays, voids and overpayments',async()=>{
  const {draft,url}=await makeDraft();
  const path='/billing/'+draft.id;
  await request(url,{tax:10,paid:20,dueDate:'2020-01-01'},'PATCH');
  const i=await request(url+'/issue',{},'POST',201);
  const p={amount:100,id:crypto.randomUUID(),method:'Cash',date:'2020-01-01'};
  await post(path+'/payment',p);
  await post(path+'/payment',p,409);
  await post(path+'/payment',{...p,id:crypto.randomUUID(),amount:0.001},400);
  await post(path+'/payment',{...p,id:crypto.randomUUID(),amount:i.totalAmount},409);
  await post(path+'/void',{},409);
  const current=await request(url,{},'GET');
  assert.equal(current.paid,120);
  assert.equal(current.balance,Math.round((i.balance-100)*100)/100);
  await post(path+'/payment',{...p,amount:current.balance,id:crypto.randomUUID()});
  assert.equal((await request(url,{},'GET')).balance,0);
  assert.equal((await pool.query('SELECT body FROM invoices WHERE id=$1',[i.id])).rows[0].body.paid,20);
  const copy=await post(path+'/copy');
  assert.equal(copy.paid,0);
  await request('/'+i.quoteId+'/invoices/'+copy.id+'/issue',{},'POST',409);
  const unpaid=await makeDraft();
  await request(unpaid.url+'/issue',{},'POST',201);
  await post('/billing/'+unpaid.draft.id+'/void');
  await post('/billing/'+unpaid.draft.id+'/payment',p,409);
});
test('directory edits and billing events are private to each owner',async()=>{
  await createUser('billingother','testpassword','Billing Other');
  const c=await post('/billing/customers',{name:'A',notes:'internal'});
  const {draft}=await makeDraft();
  const r=await fetch(baseUrl+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({username:'billingother',password:'testpassword'})});
  const other=r.headers.get('set-cookie').split(';')[0];
  const send=(path,data)=>authedFetch('/api/billing/'+path,{headers:{cookie:other,'content-type':'application/json'},
    method:data?'POST':'GET',body:JSON.stringify(data)});
  assert.deepEqual(await (await send('customers')).json(),[]);
  assert.equal((await send('customers',c)).status,404);
  assert.equal((await send(draft.id+'/copy',{})).status,404);
  assert.equal((await send(draft.id+'/receipt/deposit')).status,404);
});

const fb='/integrations/freshbooks';
async function authorize(){
  const start=await authedFetch('/api'+fb+'/connect',{redirect:'manual'});
  const state=new URL(start.headers.get('location')).searchParams.get('state');
  const callback=s=>authedFetch('/api'+fb+'/callback?code=test&state='+s,{redirect:'manual'});
  assert.equal((await callback('wrong')).status,403);
  assert.equal((await callback(state)).headers.get('location'),'/?freshbooks=connected');
  assert.equal((await callback(state)).status,403);
  const status=await (await authedFetch('/api'+fb+'/status')).json();
  assert.equal(status.businesses.length,2);
  assert.equal(JSON.stringify(status).includes('fake-'),false);
  assert.equal((await pool.query('SELECT tokens FROM freshbooks_connections',[])).rows[0].tokens.includes('fake-'),false);
  await post(fb+'/business',{account:'other'},400);
  await post(fb+'/business',{account:'B2',preferred:true});
}

test('FreshBooks OAuth, rotation, client confirmation, draft lock and timeout recovery',async()=>{
  await authorize();
  const {draft,url}=await makeDraft();
  const path=fb+'/'+draft.id;
  const account='B2';
  mock.mode='expired';
  await post(path+'/matches',{account},502);
  mock.mode='limit';
  await post(path+'/matches',{account},429);
  mock.mode='';
  const review=await post(path+'/matches',{account});
  assert.deepEqual(review.clients,[]);
  const data={account,...review,create:true};
  await post(path+'/export',{...data,create:false},400);
  mock.mode='timeout';
  await post(path+'/export',data,502);
  await post(path+'/export',data,409);
  await request(url+'/issue',{},'POST',409);
  await request(url,{},'DELETE',409);
  await post(path+'/sync-payments',{account},409);
  mock.mode='';
  const reconciled=await post(path+'/reconcile',{account});
  assert.equal(reconciled.status,'exported');
  assert.equal(mock.calls.filter(c=>c.data?.invoice).length,1);
  assert.equal(mock.calls.filter(c=>c.data?.grant_type==='refresh_token').length,2);
  assert.ok(mock.calls.some(c=>c.path.includes('/account/B2/')));
  assert.doesNotMatch(JSON.stringify(mock.created),/Sam|dayRate|action_email|margin/);
  const total=Math.round(Number(reconciled.remoteTotal)*100);
  const unpaidSync=await post(path+'/sync-payments',{account});
  assert.equal(unpaidSync.fbPaidCents,0);
  assert.equal(unpaidSync.fbOutstandingCents,total);
  mock.outstanding='0.00';
  const paidSync=await post(path+'/sync-payments',{account});
  assert.equal(paidSync.fbPaidCents,total);
  assert.equal(paidSync.fbOutstandingCents,0);
  assert.equal(paidSync.fbStatus,'draft');
  mock.outstanding=undefined;
  assert.equal(Number((await pool.query('SELECT posted FROM invoices WHERE id=$1',[draft.id])).rows[0].posted),0);
  assert.equal((await pool.query('SELECT id FROM invoice_payments WHERE invoice=$1',[draft.id])).rows.length,0);
  mock.clients.push({...mock.clients[0],id:99});
  const other=await makeDraft();
  const next=fb+'/'+other.draft.id;
  const match=await post(next+'/matches',{account});
  assert.equal(match.clients.length,2);
  assert.equal(match.clients[0].saved,true);
  mock.mode='mismatch';
  assert.equal((await post(next+'/export',{...match,account,client:'42'})).status,'review');
  await post(next+'/export',{...match,account,client:'42'},409);
  const taxed=await makeDraft();
  await request(taxed.url,{tax:1,paid:0},'PATCH');
  await post(fb+'/'+taxed.draft.id+'/matches',{account},400);
  await post(fb+'/disconnect');
  await post(next+'/reconcile',{account},409);
});

test('simultaneous payments cannot exceed the amount still due',async()=>{
  const {draft,url}=await makeDraft();
  await request(url+'/issue',{},'POST',201);
  const pay=()=>fetch(baseUrl+'/api/billing/'+draft.id+'/payment',{method:'POST',
    headers:{cookie,'content-type':'application/json'},
    body:JSON.stringify({id:crypto.randomUUID(),amount:draft.totalAmount,method:'Check',date:'2020-01-01'})});
  const results=await Promise.all([pay(),pay()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal((await request(url,{},'GET')).balance,0);
  const payments=await pool.query('SELECT id FROM invoice_payments WHERE invoice=$1',[draft.id]);
  assert.equal(payments.rows.length,1);
});

test('FreshBooks disabled leaves local billing available and makes no provider calls',async()=>{
  const before=mock.calls.length;
  const previousWebhookFlag=process.env.FRESHBOOKS_WEBHOOKS_ENABLED;
  const modulePath=require.resolve('../src/freshbooks');
  const original=require.cache[modulePath];
  delete require.cache[modulePath];
  process.env.FRESHBOOKS_ENABLED='false';
  process.env.FRESHBOOKS_WEBHOOKS_ENABLED='true';
  const local=createApp().listen(0);
  try {
    await new Promise(resolve=>local.once('listening',resolve));
    const get=path=>fetch('http://127.0.0.1:'+local.address().port+'/api'+path,{headers:{cookie},redirect:'manual'});
    const state=await (await get(fb+'/status')).json();
    assert.equal(state.enabled,false);
    assert.equal(state.webhooks.enabled,false);
    const callback=await fetch('http://127.0.0.1:'+local.address().port+'/api/webhooks/freshbooks/'+crypto.randomUUID(),
      {method:'POST',body:new URLSearchParams({name:'payment.create',object_id:'1',account_id:'B2'})});
    assert.equal(callback.status,404);
    assert.equal((await get(fb+'/connect')).status,503);
    assert.equal((await get('/billing')).status,200);
    assert.equal(mock.calls.length,before);
  } finally {
    process.env.FRESHBOOKS_ENABLED='true';
    if(previousWebhookFlag===undefined) delete process.env.FRESHBOOKS_WEBHOOKS_ENABLED;
    else process.env.FRESHBOOKS_WEBHOOKS_ENABLED=previousWebhookFlag;
    require.cache[modulePath]=original;
    await new Promise(resolve=>local.close(resolve));
  }
});
