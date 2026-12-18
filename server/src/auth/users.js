const db = require('../db');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { SEED_USERNAME, SEED_PASSWORD } = require('../config');

const BCRYPT_COST = 12;

function findByUsername(username) {
  return db.prepare('SELECT * FROM users WHERE username=?').get(username);
}

function createUser(username, password, displayName) {
  if (!username || !password) throw new Error('username and password are required');
  if (Buffer.byteLength(password) > 72 || (process.env.NODE_ENV === 'production' && password.length < 15)) {
    throw new Error('Use at least 15 characters and at most 72 bytes for the password.');
  }
  if (findByUsername(username)) {
    throw new Error(`User "${username}" already exists`);
  }
  const user = {
    id: `usr_${crypto.randomUUID()}`,
    username,
    passwordHash: bcrypt.hashSync(password, BCRYPT_COST),
    displayName: displayName || username,
    createdAt: new Date().toISOString(),
  };
  db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run(user.id, username, user.passwordHash, user.displayName, user.createdAt);
  return user;
}

const dummy = bcrypt.hashSync(crypto.randomUUID(), BCRYPT_COST);
async function verifyPassword(username, password) {
  const user = findByUsername(username);
  const ok = await bcrypt.compare(password, user?.passwordHash || dummy);
  return ok ? user : null;
}

function findById(id) {
  return db.prepare('SELECT * FROM users WHERE id=?').get(id);
}

function toPublicUser(user) {
  if (!user) return null;
  return { id: user.id, username: user.username, displayName: user.displayName };
}

function ensureSeedUser() {
  if (!SEED_USERNAME || !SEED_PASSWORD) return;
  if (findByUsername(SEED_USERNAME)) return;
  createUser(SEED_USERNAME, SEED_PASSWORD, SEED_USERNAME);
  // eslint-disable-next-line no-console
  console.log(`[auth] Seeded user "${SEED_USERNAME}" from SEED_USERNAME/SEED_PASSWORD.`);
}

module.exports = {
  createUser,
  verifyPassword,
  findById,
  findByUsername,
  toPublicUser,
  ensureSeedUser,
};
