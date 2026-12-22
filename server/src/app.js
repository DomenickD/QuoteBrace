const express = require('express');
const fs = require('fs');
const path = require('path');
const { sessionMiddleware } = require('./auth/session');
const { requireAuth } = require('./auth/middleware');
const authRoutes = require('./auth/routes');
const quotesRoutes = require('./quotes/routes');
const { IS_PRODUCTION, CLIENT_DIST_DIR } = require('./config');

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('X-Frame-Options', 'DENY');
    res.set('X-Content-Type-Options', 'nosniff');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  // This callback has its own authentication and form parser.
  app.use('/api/webhooks/freshbooks',require('./freshbooks').webhooks.receiver);
  app.use((req,res,next)=>{
    if (!['GET','HEAD'].includes(req.method) &&
        (req.get('sec-fetch-site') === 'cross-site' || !req.is('application/json') && req.get('content-type') !== 'application/json')) {
      return res.status(403).json({error:'Use a same-origin JSON request.'});
    }
    next();
  });
  app.use(express.json({limit:'512kb'}));
  app.use(sessionMiddleware);

  app.use('/api/auth', authRoutes);
  app.use('/api/billing', requireAuth, require('./quotes/billing').router);
  app.use('/api/integrations/gmail', requireAuth, require('./gmail').router);
  app.use('/api/integrations/freshbooks', requireAuth, require('./freshbooks'));
  app.use('/api/quotes', requireAuth, quotesRoutes);

  app.get('/api/health', (req, res) => res.json({ ok: true }));

  if (IS_PRODUCTION && fs.existsSync(CLIENT_DIST_DIR)) {
    app.use(express.static(CLIENT_DIST_DIR, {setHeaders(res,file) {
      if (file.endsWith('.html')) res.set('Cache-Control','no-store');
    }}));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.set('Cache-Control','no-store').sendFile(path.join(CLIENT_DIST_DIR, 'index.html'));
    });
  }

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    // eslint-disable-next-line no-console
    if (err.code==='23505' && err.constraint?.startsWith('invoice')) return res.status(409).json({error:'Already recorded, issued or exported. Refresh invoices.'});
    if (err.publicMessage) return res.status(err.status || 400).json({error:err.publicMessage});
    if (err.type === 'entity.parse.failed') return res.status(400).json({error:'Invalid JSON.'});
    console.error(err.name, err.code);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

module.exports = { createApp };
