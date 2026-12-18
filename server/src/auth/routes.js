const express = require('express');
const { verifyPassword, toPublicUser, findById } = require('./users');

const router = express.Router();

const attempts = new Map();
router.post('/login', async (req, res, next) => {
  const now = Date.now();
  for (const [ip, record] of attempts) if (record.until <= now) attempts.delete(ip);
  const record = attempts.get(req.ip) || { until: now + 900000, count: 0 };
  attempts.set(req.ip, record);
  if (++record.count > 10) return res.status(429).json({error:'Too many attempts. Try again in 15 minutes.'});
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password || Buffer.byteLength(password)>72) {
    return res.status(400).json({ error: 'username and password are required.' });
  }
  let user;
  try { user = await verifyPassword(username, password); } catch (error) { return next(error); }
  if (!user) return res.status(401).json({ error: 'Invalid username or password.' });
  attempts.delete(req.ip);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Could not start session.' });
    req.session.userId = user.id;
    res.json(toPublicUser(user));
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('quotebrace.sid');
    res.json({ ok: true });
  });
});

router.get('/me', async (req, res, next) => {
  try {
    const userId = req.session && req.session.userId;
    const user = userId ? await findById(userId) : null;
    if (!user) return res.status(401).json({ error: 'Not signed in.' });
    res.json(toPublicUser(user));
  } catch (err) { next(err); }
});

module.exports = router;
