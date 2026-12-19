const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

delete process.env.DATABASE_URL;
const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'quotebrace-test-'));
process.env.DATA_DIR = TEST_DATA_DIR;
process.env.SESSION_SECRET = 'test-secret-do-not-use-in-prod';
process.env.SEED_USERNAME = 'testowner';
process.env.SEED_PASSWORD = 'testpass123';
process.env.NODE_ENV = 'test';
delete process.env.GEMINI_API_KEY; // force fixture mode for this test run

require('../../e2e/database');
const { createApp } = require('../src/app');
const { ensureSeedUser } = require('../src/auth/users');
const { pool, migrate } = require('../src/db');

let server;
let baseUrl;
let cookie;

// The HTTP client can receive the full body before express-session finishes
// its file rename. Wait for server-side completion before reusing this cookie.
async function authedFetch(urlPath, options = {}) {
  const finished=new Promise(resolve=>server.prependOnceListener('request',(_,res)=>res.once('finish',resolve)));
  const response=await fetch(`${baseUrl}${urlPath}`, {
    ...options,
    headers: { 'content-type': 'application/json', cookie, ...(options.headers || {}) },
  });
  await finished;
  return response;
}

before(async () => {
  await migrate();
  await ensureSeedUser();
  const app = createApp();
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'testowner', password: 'testpass123' }),
  });
  assert.equal(loginRes.status, 200);
  cookie = loginRes.headers.get('set-cookie').split(';')[0];
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('unauthenticated requests to /api/quotes are rejected', async () => {
  const res = await fetch(`${baseUrl}/api/quotes`);
  assert.equal(res.status, 401);
});

test('finalize is blocked until all materials are confirmed and assumptions are set, then succeeds', async () => {
  const createRes = await authedFetch('/api/quotes', { method: 'POST' });
  assert.equal(createRes.status, 201);
  const draft = await createRes.json();
  assert.equal(draft.materials.length,0);
  draft.customer.name='Dana';
  draft.jobType='Vanity install';
  draft.baseDays=1;
  draft.materials=[require('../src/quotes/model').blankMaterial({name:'Vanity'})];
  const quote = await (await authedFetch('/api/quotes/'+draft.id,{method:'PUT',body:JSON.stringify(draft)})).json();
  const materialId = quote.materials[0].id;

  // Not ready yet: material unpriced, no crew, no assumptions.
  const blockedFinalize = await authedFetch(`/api/quotes/${quote.id}/finalize`, { method: 'POST' });
  assert.equal(blockedFinalize.status, 409);
  const blockedBody = await blockedFinalize.json();
  assert.ok(blockedBody.errors.length > 0);

  const totalsBefore = await (await authedFetch(`/api/quotes/${quote.id}/totals`)).json();
  assert.equal(totalsBefore.readyToFinalize.ready, false);
  assert.equal(totalsBefore.estimatedCost, null);

  // Confirm the material price manually (recording a source, per the spec).
  const confirmRes = await authedFetch(`/api/quotes/${quote.id}/materials/${materialId}/confirm-price`, {
    method: 'POST',
    body: JSON.stringify({ unitPrice: 349, source: 'manual' }),
  });
  assert.equal(confirmRes.status, 200);
  const confirmed = await confirmRes.json();
  assert.equal(confirmed.priceStatus, 'confirmed');
  assert.equal(confirmed.sourceTitle, 'Manually entered by owner');

  // Still blocked: crew/assumptions not set yet.
  const stillBlocked = await authedFetch(`/api/quotes/${quote.id}/finalize`, { method: 'POST' });
  assert.equal(stillBlocked.status, 409);

  await authedFetch(`/api/quotes/${quote.id}/crew`, {
    method: 'PATCH',
    body: JSON.stringify({ crew: [{ name: 'Lead', dayRate: 400, days: 1 }, { name: 'Helper', dayRate: 200, days: 1 }] }),
  });
  await authedFetch(`/api/quotes/${quote.id}/assumptions`, {
    method: 'PATCH',
    body: JSON.stringify({ otherCosts: 50, targetMarginPercent: 25 }),
  });

  const totalsAfter = await (await authedFetch(`/api/quotes/${quote.id}/totals`)).json();
  assert.equal(totalsAfter.readyToFinalize.ready, true);
  assert.equal(totalsAfter.estimatedCost, 999);
  assert.equal(totalsAfter.preTaxQuote, 1332);

  const finalizeRes = await authedFetch(`/api/quotes/${quote.id}/finalize`, { method: 'POST' });
  assert.equal(finalizeRes.status, 200);
  const finalized = await finalizeRes.json();
  assert.equal(finalized.status, 'finalized');

  // Customer view never exposes crew pay, overhead, or profit.
  const customerView = await (await authedFetch(`/api/quotes/${quote.id}/customer-view`)).json();
  assert.equal(customerView.total, 1332);
  const serialized = JSON.stringify(customerView);
  assert.ok(!serialized.includes('crew'));
  assert.ok(!serialized.includes('dayRate'));
  assert.ok(!serialized.includes('otherCosts'));
  assert.ok(!serialized.includes('Profit') && !serialized.includes('profit'));
});

test('saved workers, buffered costs, edit conflicts, reopening and persistence',async()=>{
  async function request(path,body={},method='POST',status=200) {
    const response=await authedFetch('/api/quotes'+path,{method,body:JSON.stringify(body)});
    assert.equal(response.status,status);
    return response.json();
  }
  const worker=await request('/workers',{name:'Lee',dayRate:300});
  const q=await request('',{},'POST',201);
  const path='/'+q.id;
  Object.assign(q,{customer:{name:'Taylor',address:'21 Main',phone:'555',email:'a@example.com'},
    jobType:'Deck',baseDays:2,bufferDays:0.5,crew:[worker],
    materials:[require('../src/quotes/model').blankMaterial({name:'Boards',unitPrice:25})]});
  await request(path,{...q,baseDays:-1},'PUT',400);
  await request(path,{...q,crew:[worker,worker]},'PUT',400);
  const draft=await request(path,q,'PUT');
  await request(path,q,'PUT',409);
  await request(path+'/chat',{message:'Hello'},'POST',503);
  assert.equal((await request(path+'/materials/'+draft.materials[0].id+'/search',{},'POST',200)).source,'catalog');
  await request('/workers',{name:'Lee',dayRate:500});
  const totals=await (await authedFetch('/api/quotes'+path+'/totals')).json();
  assert.equal(totals.crewTotal,750);
  assert.equal(totals.estimatedCost,775);
  const finalized=await request(path+'/finalize');
  await request(path,finalized,'PUT',409);
  await request('/business-profile',{businessName:'Example'});
  const draftInvoice=await request(path+'/invoices',{version:finalized.version},'POST',201);
  assert.equal(draftInvoice.status,'draft');
  assert.equal(draftInvoice.crew,undefined);
  await request(path+'/invoices/'+draftInvoice.id,{tax:5,paid:5000,terms:'Due on receipt'},'PATCH',400);
  const patched=await request(path+'/invoices/'+draftInvoice.id,{tax:5,paid:100,terms:'Due on receipt'},'PATCH');
  assert.equal(patched.balance,938.33);
  const issued=await request(path+'/invoices/'+draftInvoice.id+'/issue',{},'POST',201);
  assert.equal(issued.status,'issued');
  assert.ok(issued.invoiceNumber.startsWith('INV-'));
  assert.equal(issued.crew,undefined);
  await request(path+'/invoices',{version:finalized.version},'POST',409);
  const reopened=await request(path+'/reopen');
  await request(path+'/invoices',{version:reopened.version},'POST',409);
  const listAfterReopen=await (await authedFetch('/api/quotes'+path+'/invoices')).json();
  assert.equal(listAfterReopen.length,1);
  assert.equal(listAfterReopen[0].invoiceNumber,issued.invoiceNumber);
  await request(path,{version:reopened.version},'DELETE',409);
  const edited=await request(path,{...reopened,dimensions:'10 ft'},'PUT');
  assert.equal(edited.crew[0].dayRate,300);
  const { rows } = await pool.query('SELECT body FROM quotes WHERE id=$1', [q.id]);
  const loaded = rows[0].body;
  assert.equal(loaded.dimensions,'10 ft');
  assert.deepEqual(loaded.customer,q.customer);
});

test('demo price results are clearly labeled',async()=>{
  const result=await require('../src/gemini/fixtureClient').searchMaterialPrice({material:{name:'Vanity'}});
  assert.ok(result.candidates.length);
  for (const candidate of result.candidates) {
    assert.equal(candidate.status, 'needs_confirmation');
    assert.equal(candidate.isFixture, true);
    if (candidate.unitPrice !== undefined) assert.ok(candidate.sourceUrl);
  }
});

test('private catalog, templates and receipt data cannot cross account boundaries',async()=>{
  const owner=await require('../src/auth/users').createUser('another','testpassword','New');
  const workshop=require('../src/quotes/workshop');
  const data=await workshop.tools(owner.id);
  assert.deepEqual(data,{catalog:[],prefs:{},profile:{},templates:[]});
  const q=await require('../src/quotes/store').save(require('../src/quotes/model').createQuote(owner.id));
  for(const route of ['photo','job','template','copy']){
    const res=await authedFetch('/api/quotes/'+q.id+'/'+route,{method:'POST',body:'{}'});
    assert.equal(res.status,403);
  }
  const store=require('../src/quotes/store');
  const old={...q};
  await store.save(q);
  await assert.rejects(store.save(old,[{id:crypto.randomUUID(),date:new Date().toISOString()}]),{status:409});
  assert.equal((await workshop.catalog(owner.id)).length,0);
});

test('free price imports validate the whole batch, isolate owners and ignore repeat submissions',async()=>{
  const row={store:'Home Depot',name:'Handle',unit:'each',packSize:1,unitPrice:5,sku:'001',
    url:'https://www.homedepot.com/p/handle/1',area:'90210'};
  const submit=rows=>authedFetch('/api/quotes/prices',{method:'POST',body:JSON.stringify({rows})});
  const prices=async()=>(await (await authedFetch('/api/quotes/settings')).json()).catalog.filter(p=>p.sku==='001');
  for(const bad of [{url:'https://www.lowes.com/p/1'},{url:'https://homedepot.com.example.org/'},
    {date:'2025-02-30'},{unitPrice:0},{packSize:0},{store:'Elsewhere'},{tier:'Unknown'}]){
    assert.equal((await submit([row,{...row,sku:'002',...bad}])).status,400);
  }
  assert.equal((await submit([row,row])).status,400);
  assert.deepEqual(await prices(),[]);
  assert.deepEqual(await (await submit([row])).json(),{added:1});
  assert.deepEqual(await (await submit([row])).json(),{added:0});
  assert.deepEqual(await (await submit([{...row,unitPrice:6}])).json(),{added:1});
  const history=await prices();
  assert.deepEqual(history.map(p=>p.unitPrice),[6,5]);
  assert.equal(history[0].sourceUrl,row.url);
  const user=await require('../src/auth/users').createUser('booktest','testpassword','Other');
  const workshop=require('../src/quotes/workshop');
  assert.deepEqual(await workshop.catalog(user.id),[]);
  assert.deepEqual(await workshop.recordPrices(user.id,[row]),{added:1});
});
