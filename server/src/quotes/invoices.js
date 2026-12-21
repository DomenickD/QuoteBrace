const { pool } = require('../db');
const { randomUUID } = require('node:crypto');

// Strips invoice metadata columns, leaving just the document stored as the
// invoices table's JSONB body (customer/scope/tax/terms/etc).
function invoiceBody(invoice) {
  const {id,quoteId,quoteRevision,invoiceNumber,status,totalAmount,createdAt,issuedAt,legacy,integration,...body} = invoice;
  return body;
}

function fromRow(row) {
  const paid = (Math.round((row.body.paid || 0)*100)+Number(row.posted || 0))/100;
  const balance = row.status==='void' ? 0 : Math.round((row.totalAmount-paid)*100)/100;
  return { ...row.body, paid, balance, integration:row.export, id: row.id, quoteId: row.quoteId, quoteRevision: row.quoteRevision,
    invoiceNumber: row.invoiceNumber, status: row.status, totalAmount: row.totalAmount,
    createdAt: row.createdAt, issuedAt: row.issuedAt };
}

async function listForQuote(owner, quoteId) {
  const { rows } = await pool.query(
    'SELECT * FROM invoices WHERE owner=$1 AND "quoteId"=$2 ORDER BY "createdAt"', [owner, quoteId]);
  return rows.map(fromRow);
}

async function get(owner, id) {
  const { rows } = await pool.query('SELECT * FROM invoices WHERE owner=$1 AND id=$2', [owner, id]);
  return rows[0] ? fromRow(rows[0]) : null;
}

async function createDraft(owner, quoteId, quoteRevision, body, totalAmount) {
  const id = `inv_${randomUUID()}`;
  const createdAt = new Date().toISOString();
  const { rows } = await pool.query(
    `INSERT INTO invoices(id,owner,"quoteId","quoteRevision",status,"totalAmount","createdAt",body)
     VALUES($1,$2,$3,$4,'draft',$5,$6,$7) RETURNING *`,
    [id, owner, quoteId, String(quoteRevision), totalAmount, createdAt, JSON.stringify(body)]);
  return fromRow(rows[0]);
}

async function updateDraft(owner, id, body, totalAmount) {
  const { rows } = await pool.query(
    `UPDATE invoices SET body=$3,"totalAmount"=$4 WHERE owner=$1 AND id=$2 AND status='draft' AND export IS NULL RETURNING *`,
    [owner, id, JSON.stringify(body), totalAmount]);
  if (!rows[0]) throw Object.assign(new Error(), { status: 409, publicMessage: 'Draft invoice not found or already issued.' });
  return fromRow(rows[0]);
}

async function removeDraft(owner, id) {
  const result = await pool.query(`DELETE FROM invoices WHERE owner=$1 AND id=$2 AND status='draft' AND export IS NULL`, [owner, id]);
  if (!result.rowCount) throw Object.assign(new Error(), { status: 409, publicMessage: 'Draft invoice not found or already issued.' });
}

// Sequence allocation and the status flip must be atomic together. Done as one
// writable-CTE statement (matching store.js's save() pattern) rather than a
// BEGIN/COMMIT transaction, so it works through the same pool.query() call every
// other query in this codebase uses - no dedicated client/connection needed.
// If the draft isn't found, the "draft" CTE is empty, so the sequence INSERT
// never runs (no number is burned) and the final UPDATE affects zero rows.
async function issue(owner, id, body, totalAmount) {
  const prefix = 'INV-' + new Date().getFullYear();
  const issuedAt = new Date().toISOString();
  const { rows } = await pool.query(
    `WITH draft AS (
      SELECT id FROM invoices WHERE owner=$1 AND id=$2 AND status='draft' AND export IS NULL AND body=$5::jsonb FOR UPDATE
    ), seq AS (
      INSERT INTO invoice_sequences(owner,prefix,"nextNumber")
      SELECT $1,$3,2 FROM draft
      ON CONFLICT(owner,prefix) DO UPDATE SET "nextNumber"=invoice_sequences."nextNumber"+1
      RETURNING "nextNumber"-1 AS n
    )
    UPDATE invoices SET status='issued',"invoiceNumber"=$3||'-'||lpad(seq.n::text,4,'0'),
      "issuedAt"=$4,body=$5,"totalAmount"=$6
    FROM seq WHERE invoices.id=$2 AND invoices.owner=$1 RETURNING invoices.*`,
    [owner, id, prefix, issuedAt, JSON.stringify(body), totalAmount]);
  if (!rows[0]) throw Object.assign(new Error(), { status: 409, publicMessage: 'Draft invoice not found or already issued.' });
  return fromRow(rows[0]);
}

module.exports = { invoiceBody, fromRow, listForQuote, get, createDraft, updateDraft, removeDraft, issue };
