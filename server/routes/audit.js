const express = require('express');
const AuditLog = require('../models/AuditLog');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();

router.get('/', requireRole('admin', 'analyst'), async (req, res, next) => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 40));
    const logs = await AuditLog.find().sort({ createdAt: -1 }).limit(limit);
    res.json(logs);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
