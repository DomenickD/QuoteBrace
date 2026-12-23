const session = require('express-session');
const FileStore = require('session-file-store')(session);
const { SESSIONS_DIR, SESSION_SECRET, IS_PRODUCTION } = require('../config');

if (!SESSION_SECRET || (IS_PRODUCTION && (SESSION_SECRET.length < 32 || SESSION_SECRET.startsWith('change-me')))) {
  throw new Error('SESSION_SECRET is required. Set it in your .env (see .env.example).');
}

const store = new FileStore({
  path: SESSIONS_DIR,
  logFn: () => {}, // quiet; errors still throw where relevant
});
// On Windows, concurrent read-only requests can lock the file during a
// touch/rename. The cookie has a fixed expiry (rolling is off), so only
// modified sessions need to be written. Login and logout still save/destroy.
if (process.platform === 'win32') store.touch = undefined;

const sessionMiddleware = session({
  store,
  secret: SESSION_SECRET,
  name: 'quotebrace.sid',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: (process.env.FRESHBOOKS_ENABLED==='true' || process.env.GMAIL_ENABLED==='true') ? 'lax' : 'strict',
    secure: IS_PRODUCTION,
    maxAge: 12 * 60 * 60 * 1000,
  },
});

module.exports = { sessionMiddleware };
