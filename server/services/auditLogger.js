const AuditLog = require('../models/AuditLog');

/**
 * Record an immutable compliance audit event without breaking caller execution
 * if the database is disconnected during unit tests.
 */
async function recordAudit(req, action, resourceType, resourceId = '', details = {}) {
  try {
    if (!AuditLog.db || AuditLog.db.readyState !== 1) return;
    await AuditLog.create({
      userId: req.user?.id || 'anonymous',
      username: req.user?.username || details.username || 'system',
      role: req.user?.role || details.role || 'system',
      action,
      resourceType,
      resourceId: resourceId ? String(resourceId) : '',
      details
    });
  } catch (err) {
    console.warn('[audit] failed to record audit event:', err.message);
  }
}

module.exports = { recordAudit };
