const { pool } = require('../db');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { SEED_USERNAME, SEED_PASSWORD } = require('../config');

const BCRYPT_COST = 12;

async function findByUsername(username) {
  const { rows } = await pool.query('SELECT * FROM users WHERE username=$1', [username]);
  return rows[0] || null;
}

async function createUser(username, password, displayName) {
  if (!username || !password) throw new Error('username and password are required');
  if (Buffer.byteLength(password) > 72 || (process.env.NODE_ENV === 'production' && password.length < 15)) {
    throw new Error('Use at least 15 characters and at most 72 bytes for the password.');
  }
  if (await findByUsername(username)) {
    throw new Error(`User "${username}" already exists`);
  }
  const user = {
    id: `usr_${crypto.randomUUID()}`,
    username,
    passwordHash: bcrypt.hashSync(password, BCRYPT_COST),
    displayName: displayName || username,
    createdAt: new Date().toISOString(),
  };
  await pool.query('INSERT INTO users VALUES($1,$2,$3,$4,$5)',
    [user.id, username, user.passwordHash, user.displayName, user.createdAt]);
  return user;
}

const dummy = bcrypt.hashSync(crypto.randomUUID(), BCRYPT_COST);
async function verifyPassword(username, password) {
  const user = await findByUsername(username);
  const ok = await bcrypt.compare(password, user?.passwordHash || dummy);
  return ok ? user : null;
}

async function findById(id) {
  const { rows } = await pool.query('SELECT * FROM users WHERE id=$1', [id]);
  return rows[0] || null;
}

function toPublicUser(user) {
  if (!user) return null;
  return { id: user.id, username: user.username, displayName: user.displayName };
}

async function ensureSeedUser() {
  if (!SEED_USERNAME || !SEED_PASSWORD) return;
  if (await findByUsername(SEED_USERNAME)) return;
  await createUser(SEED_USERNAME, SEED_PASSWORD, SEED_USERNAME);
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
