const session = require('express-session');
const FileStore = require('session-file-store')(session);
const { SESSIONS_DIR, SESSION_SECRET, IS_PRODUCTION } = require('../config');

if (!SESSION_SECRET || (IS_PRODUCTION && (SESSION_SECRET.length < 32 || SESSION_SECRET.startsWith('change-me')))) {
  throw new Error('SESSION_SECRET is required. Set it in your .env (see .env.example).');
}

const sessionMiddleware = session({
  store: new FileStore({
    path: SESSIONS_DIR,
    logFn: () => {}, // quiet; errors still throw where relevant
  }),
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
