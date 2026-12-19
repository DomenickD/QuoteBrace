const { Pool } = require('pg');
const { DATABASE_URL } = require('./config');

const pool = new Pool({ connectionString: DATABASE_URL });

async function migrate() {
  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS citext;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username CITEXT UNIQUE,
      "passwordHash" TEXT NOT NULL, "displayName" TEXT, "createdAt" TEXT
    );
    CREATE TABLE IF NOT EXISTS estimating (
      owner TEXT REFERENCES users(id), kind TEXT, name CITEXT, body JSONB NOT NULL,
      PRIMARY KEY(owner,kind,name)
    );
    CREATE TABLE IF NOT EXISTS material_prices (
      id TEXT PRIMARY KEY, owner TEXT REFERENCES users(id), recorded TIMESTAMPTZ, body JSONB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS material_prices_recent ON material_prices(owner,recorded DESC);
    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY, owner TEXT REFERENCES users(id),
      name CITEXT, "dayRate" DOUBLE PRECISION NOT NULL, UNIQUE(owner,name)
    );
    CREATE TABLE IF NOT EXISTS quotes (
      id TEXT PRIMARY KEY, owner TEXT REFERENCES users(id),
      updated TEXT, body JSONB NOT NULL
    );
  `);
  // "dayRate" keeps its name for every pay type - its unit (per day/hour/week) is
  // determined by "payType". Renaming would touch every call site for no benefit.
  await pool.query(`
    ALTER TABLE workers ADD COLUMN IF NOT EXISTS "payType" TEXT NOT NULL DEFAULT 'daily';
    ALTER TABLE workers ADD COLUMN IF NOT EXISTS "hoursPerDay" DOUBLE PRECISION NOT NULL DEFAULT 8;
    CREATE TABLE IF NOT EXISTS invoice_sequences (
      owner TEXT REFERENCES users(id), prefix TEXT, "nextNumber" INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(owner,prefix)
    );
    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY, owner TEXT REFERENCES users(id),
      "quoteId" TEXT REFERENCES quotes(id), "quoteRevision" TEXT NOT NULL,
      "invoiceNumber" TEXT, status TEXT NOT NULL DEFAULT 'draft',
      "totalAmount" DOUBLE PRECISION, "createdAt" TEXT, "issuedAt" TEXT,
      body JSONB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS invoices_owner_quote ON invoices(owner,"quoteId");
    CREATE UNIQUE INDEX IF NOT EXISTS invoices_owner_number ON invoices(owner,"invoiceNumber") WHERE "invoiceNumber" IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_issued_per_revision ON invoices(owner,"quoteId","quoteRevision") WHERE status='issued';
  `);
}

module.exports = { pool, migrate };
