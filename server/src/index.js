function createShutdownHandler({
  getServer,
  pool,
  exit = (code) => process.exit(code),
  log = (msg) => console.log(msg), // eslint-disable-line no-console
  timeoutMs = 5000,
}) {
  let shutdownPromise = null;

  return (signal) => {
    if (shutdownPromise) return shutdownPromise;

    log(`Received ${signal}, shutting down gracefully...`);
    const forceTimer = setTimeout(() => {
      exit(0);
    }, timeoutMs);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();

    shutdownPromise = (async () => {
      const server = getServer();
      if (server) {
        if (typeof server.closeIdleConnections === 'function') {
          server.closeIdleConnections();
        }
        await new Promise((resolve) => {
          server.close(() => resolve());
        });
      }
      if (pool && typeof pool.end === 'function') {
        await pool.end().catch(() => {});
      }
      clearTimeout(forceTimer);
      exit(0);
    })();

    return shutdownPromise;
  };
}

async function start() {
  const { createApp } = require('./app');
  const { ensureSeedUser } = require('./auth/users');
  const { migrate, pool } = require('./db');
  const { PORT, NODE_ENV } = require('./config');
  const gemini = require('./gemini/client');

  let server = null;
  const shutdown = createShutdownHandler({
    getServer: () => server,
    pool,
  });

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await migrate();
  await ensureSeedUser();

  const app = createApp();
  server = app.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`QuoteBrace server listening on port ${PORT} (${NODE_ENV}).`);
    // eslint-disable-next-line no-console
    console.log(gemini.isUsingFixtures()
      ? '[gemini] GEMINI_API_KEY not set - manual quoting only.'
      : '[gemini] GEMINI_API_KEY set - using live Gemini calls.');
  });

  const stopWebhooks = require('./freshbooks').webhooks.startWorker();
  server.once('close',stopWebhooks);
  return server;
}

if (require.main === module) {
  start().catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to start QuoteBrace server:', err);
    process.exit(1);
  });
}

module.exports = { createShutdownHandler, start };
