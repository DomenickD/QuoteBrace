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
