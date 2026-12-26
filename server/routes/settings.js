const express = require('express');
const { z } = require('zod');
const { execFile } = require('node:child_process');
const Settings = require('../models/Settings');
const { requireRole } = require('../middleware/rbac');
const { validateBody } = require('../middleware/validate');
const { recordAudit } = require('../services/auditLogger');
const { getPoolStats } = require('../services/workerPool');
const { checkOllamaStatus } = require('../services/llmAdapter');
const { getSafeChildEnv } = require('../services/sandbox');

const router = express.Router();

const updateSettingsSchema = z.object({
  quantizationLevel: z.enum(['int8', 'int4', 'fp16', 'fp32']).optional(),
  hardwareProfile: z.enum(['cpu', 'gpu', 'npu']).optional(),
  z3Strictness: z.enum(['relaxed', 'standard', 'strict']).optional(),
  saeAdvancedMode: z.boolean().optional(),
  offlineMode: z.boolean().optional(),
  telemetryDisabled: z.boolean().optional(),
  maxReverifyAttempts: z.number().int().min(1).max(10).optional()
});

function checkBinary(cmd, args = ['--version']) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 1500, env: getSafeChildEnv() }, (err) => {
      resolve(!(err && err.code === 'ENOENT'));
    });
  });
}

router.get('/', async (req, res, next) => {
  try {
    let settings = await Settings.findOne({ key: 'global' });
    if (!settings) {
      settings = await Settings.create({ key: 'global' });
    }
    const [clangAvailable, rustcAvailable, ollamaStatus] = await Promise.all([
      checkBinary('clang'),
      checkBinary('rustc'),
      checkOllamaStatus()
    ]);
    res.json({
      ...settings.toObject(),
      capabilities: {
        clangAst: clangAvailable,
        z3Wasm: true,
        rustcBorrowChecker: rustcAvailable,
        workerPool: getPoolStats(),
        localLlm: ollamaStatus
      }
    });
  } catch (err) {
    next(err);
  }
});

router.put('/', requireRole('admin'), validateBody(updateSettingsSchema), async (req, res, next) => {
  try {
    const settings = await Settings.findOneAndUpdate(
      { key: 'global' },
      { $set: req.body },
      { new: true, upsert: true }
    );
    await recordAudit(req, 'settings.update', 'settings', 'global', req.body);
    res.json(settings);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
