const { createApp } = require('./app');
const { ensureSeedUser } = require('./auth/users');
const { migrate } = require('./db');
const { PORT, NODE_ENV } = require('./config');
const gemini = require('./gemini/client');

(async () => {
  await migrate();
  await ensureSeedUser();

  const app = createApp();
  app.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`QuoteBrace server listening on port ${PORT} (${NODE_ENV}).`);
    // eslint-disable-next-line no-console
    console.log(gemini.isUsingFixtures()
      ? '[gemini] GEMINI_API_KEY not set - manual quoting only.'
      : '[gemini] GEMINI_API_KEY set - using live Gemini calls.');
  });
})().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start QuoteBrace server:', err);
  process.exit(1);
});
