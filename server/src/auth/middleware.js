const { findById, toPublicUser } = require('./users');

async function requireAuth(req, res, next) {
  try {
    const userId = req.session && req.session.userId;
    if (!userId) return res.status(401).json({ error: 'Sign-in required.' });
    const user = await findById(userId);
    if (!user) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: 'Sign-in required.' });
    }
    req.user = toPublicUser(user);
    next();
  } catch (err) { next(err); }
}

module.exports = { requireAuth };
