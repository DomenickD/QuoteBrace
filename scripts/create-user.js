#!/usr/bin/env node
const { createUser } = require('../server/src/auth/users');

const [, , username, password, displayName] = process.argv;

if (!username || !password) {
  console.error('Usage: node scripts/create-user.js <username> <password> [displayName]');
  process.exit(1);
}

try {
  const user = createUser(username, password, displayName);
  console.log(`Created user "${user.username}" (${user.id}).`);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
