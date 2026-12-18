const { findById, toPublicUser } = require('./users');

function requireAuth(req, res, next) {
  const userId = req.session && req.session.userId;
  if (!userId) return res.status(401).json({ error: 'Sign-in required.' });
  const user = findById(userId);
  if (!user) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: 'Sign-in required.' });
  }
  req.user = toPublicUser(user);
  next();
}

module.exports = { requireAuth };
