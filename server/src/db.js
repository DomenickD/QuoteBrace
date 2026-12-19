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
}

module.exports = { pool, migrate };
