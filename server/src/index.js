const { createApp } = require('./app');
const { ensureSeedUser } = require('./auth/users');
const { PORT, NODE_ENV } = require('./config');
const gemini = require('./gemini/client');

ensureSeedUser();

const app = createApp();
app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`QuoteBrace server listening on port ${PORT} (${NODE_ENV}).`);
  // eslint-disable-next-line no-console
  console.log(gemini.isUsingFixtures()
    ? '[gemini] GEMINI_API_KEY not set - manual quoting only.'
    : '[gemini] GEMINI_API_KEY set - using live Gemini calls.');
});
