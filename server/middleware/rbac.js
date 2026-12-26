/**
 * Role-based access control guard.
 * @param {...string} allowedRoles Roles allowed to invoke the route.
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: requires role ${allowedRoles.join(' or ')}`
      });
    }
    next();
  };
}

module.exports = { requireRole };
