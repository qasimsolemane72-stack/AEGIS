const express = require('express');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const User = require('../models/User');
const { authRequired } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { validateBody } = require('../middleware/validate');
const { getJwtSecret } = require('../config/jwt');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const registerSchema = z.object({
  username: z.string().trim().min(3, 'Username must be at least 3 characters').max(64),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128)
});

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username and password required'),
  password: z.string().min(1, 'Username and password required')
});

router.post('/register', validateBody(registerSchema), async (req, res, next) => {
  try {
    if (process.env.ALLOW_SELF_REGISTER === 'false') {
      return res.status(403).json({ error: 'Self-registration is disabled in this environment' });
    }

    const { username, password } = req.body;
    const existing = await User.findOne({ username });
    if (existing) return res.status(409).json({ error: 'Username already taken' });

    const passwordHash = await User.hashPassword(password);
    // Least privilege: public self-registration always provisions read-only viewer role
    const user = await User.create({
      username,
      passwordHash,
      role: 'viewer'
    });

    await recordAudit(req, 'auth.register', 'user', user._id, { username: user.username, role: user.role });

    const token = signToken(user);
    res.status(201).json({
      token,
      user: { id: user._id, username: user.username, role: user.role }
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const { username, password } = req.body;
    const user = await User.findOne({ username });
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    await recordAudit(req, 'auth.login', 'user', user._id, { username: user.username, role: user.role });

    const token = signToken(user);
    res.json({
      token,
      user: { id: user._id, username: user.username, role: user.role }
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authRequired, async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id).select('-passwordHash');
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json({ id: user._id, username: user.username, role: user.role });
  } catch (err) {
    next(err);
  }
});

router.get('/users', authRequired, requireRole('admin'), async (req, res, next) => {
  try {
    const users = await User.find().select('-passwordHash').sort({ createdAt: -1 });
    res.json(users);
  } catch (err) {
    next(err);
  }
});

function signToken(user) {
  return jwt.sign(
    { id: user._id, username: user.username, role: user.role, type: 'access' },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '24h' }
  );
}

module.exports = router;
