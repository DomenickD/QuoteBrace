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
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), body JSONB NOT NULL,
      updated TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS customers_owner ON customers(owner);
    ALTER TABLE invoices ADD COLUMN IF NOT EXISTS posted BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE invoices ADD COLUMN IF NOT EXISTS export JSONB;
    CREATE UNIQUE INDEX IF NOT EXISTS invoice_authority ON invoices(owner,"quoteId","quoteRevision")
      WHERE status='issued' OR export IS NOT NULL;
    CREATE TABLE IF NOT EXISTS invoice_payments (
      owner TEXT REFERENCES users(id), invoice TEXT REFERENCES invoices(id), id TEXT,
      cents BIGINT NOT NULL CHECK(cents>0), method TEXT, date TEXT, reference TEXT, notes TEXT,
      created TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(owner,invoice,id)
    );
    CREATE TABLE IF NOT EXISTS gmail_oauth (
      session TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      state TEXT NOT NULL, verifier TEXT NOT NULL, expires TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gmail_connections (
      owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL, token TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS freshbooks_oauth (
      session TEXT PRIMARY KEY, owner TEXT REFERENCES users(id), state TEXT, expires TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS freshbooks_connections (
      owner TEXT PRIMARY KEY REFERENCES users(id), tokens TEXT, businesses JSONB, account TEXT,
      preferred BOOLEAN NOT NULL DEFAULT false, refreshing TEXT, started TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS freshbooks_webhooks (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      account TEXT NOT NULL, callback TEXT, challenge_callback TEXT, verifier TEXT,
      verified BOOLEAN NOT NULL DEFAULT false, UNIQUE(owner,account)
    );
    CREATE TABLE IF NOT EXISTS freshbooks_webhook_jobs (
      hook TEXT REFERENCES freshbooks_webhooks(id) ON DELETE CASCADE,
      invoice TEXT REFERENCES invoices(id) ON DELETE CASCADE,
      generation BIGINT NOT NULL DEFAULT 1, attempts INTEGER NOT NULL DEFAULT 0,
      run_after TIMESTAMPTZ NOT NULL DEFAULT now(), lease TEXT, lease_until TIMESTAMPTZ,
      PRIMARY KEY(hook,invoice)
    );
    CREATE TABLE IF NOT EXISTS freshbooks_clients (
      owner TEXT REFERENCES users(id), account TEXT, customer TEXT, client TEXT NOT NULL,
      PRIMARY KEY(owner,account,customer)
    );
    CREATE INDEX IF NOT EXISTS invoices_owner_quote ON invoices(owner,"quoteId");
    CREATE UNIQUE INDEX IF NOT EXISTS invoices_owner_number ON invoices(owner,"invoiceNumber") WHERE "invoiceNumber" IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS invoices_one_issued_per_revision ON invoices(owner,"quoteId","quoteRevision") WHERE status='issued';
  `);
}

module.exports = { pool, migrate };
