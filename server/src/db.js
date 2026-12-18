const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR, USERS_FILE } = require('./config');

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'quotes.sqlite'));
db.exec(`
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE,
    passwordHash TEXT NOT NULL, displayName TEXT, createdAt TEXT
  );
  CREATE TABLE IF NOT EXISTS workers (
    id TEXT PRIMARY KEY, owner TEXT REFERENCES users(id),
    name TEXT COLLATE NOCASE, dayRate REAL NOT NULL, UNIQUE(owner,name)
  );
  CREATE TABLE IF NOT EXISTS quotes (
    id TEXT PRIMARY KEY, owner TEXT REFERENCES users(id),
    updated TEXT, body TEXT NOT NULL
  );
`);
if (fs.existsSync(USERS_FILE) && !db.prepare('SELECT 1 FROM users').get()) {
  const users = JSON.parse(fs.readFileSync(USERS_FILE,'utf8')).users;
  db.exec('BEGIN');
  for (const u of users) {
    db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run(u.id,u.username,u.passwordHash,u.displayName || u.username,u.createdAt || null);
  }
  db.exec('COMMIT');
}
module.exports = db;
