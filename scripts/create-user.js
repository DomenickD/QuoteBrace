#!/usr/bin/env node
const { createUser } = require('../server/src/auth/users');
const { migrate, pool } = require('../server/src/db');

const [, , username, password, displayName] = process.argv;

if (!username || !password) {
  console.error('Usage: node scripts/create-user.js <username> <password> [displayName]');
  process.exit(1);
}

(async () => {
  try {
    await migrate();
    const user = await createUser(username, password, displayName);
    console.log(`Created user "${user.username}" (${user.id}).`);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
