const path = require('path');

const DATA_DIR = path.resolve(process.cwd(), process.env.DATA_DIR || './server/src/data');

module.exports = {
  DATA_DIR,
  SESSIONS_DIR: path.join(DATA_DIR, 'sessions'),
  PORT: Number(process.env.PORT) || 4000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  IS_PRODUCTION: process.env.NODE_ENV === 'production',
  SESSION_SECRET: process.env.SESSION_SECRET,
  SEED_USERNAME: process.env.SEED_USERNAME,
  SEED_PASSWORD: process.env.SEED_PASSWORD,
  DATABASE_URL: process.env.DATABASE_URL,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  CLIENT_DIST_DIR: path.resolve(process.cwd(), 'client', 'dist'),
};
