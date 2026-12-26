const express = require('express');
const { z } = require('zod');
const Scan = require('../models/Scan');
const Project = require('../models/Project');
const { requireRole } = require('../middleware/rbac');
const { validateBody, validateObjectId } = require('../middleware/validate');
const { runScanJob, cancelScan, subscribeScan } = require('../services/jobRunner');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const startScanSchema = z.object({
  projectId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId'),
  scope: z.enum(['full', 'diff', 'folder', 'file']).default('full'),
  scopePath: z.string().max(300).optional()
});

router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.projectId) filter.projectId = req.query.projectId;
    const scans = await Scan.find(filter).sort({ createdAt: -1 }).populate('projectId', 'name');
    res.json(scans);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', validateObjectId('id'), async (req, res, next) => {
  try {
    const scan = await Scan.findById(req.params.id).populate('projectId', 'name');
    if (!scan) return res.status(404).json({ error: 'Scan not found' });
    res.json(scan);
  } catch (err) {
    next(err);
  }
});

// Server-Sent Events stream for real-time scan pipeline updates
router.get('/:id/stream', validateObjectId('id'), async (req, res, next) => {
  try {
    const scan = await Scan.findById(req.params.id);
    if (!scan) return res.status(404).json({ error: 'Scan not found' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (payload) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    sendEvent({ type: 'snapshot', scan });
    if (['completed', 'failed', 'cancelled'].includes(scan.status)) {
      return res.end();
    }

    const unsubscribe = subscribeScan(req.params.id, (payload) => {
      sendEvent(payload);
      if (['completed', 'failed', 'cancelled'].includes(payload.type)) {
        unsubscribe();
        res.end();
      }
    });

    req.on('close', () => {
      unsubscribe();
    });
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRole('admin', 'analyst'), validateBody(startScanSchema), async (req, res, next) => {
  try {
    const { projectId, scope, scopePath } = req.body;
    const project = await Project.findById(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const scan = await Scan.create({
      projectId,
      scope,
      scopePath,
      status: 'running',
      startedAt: new Date(),
      pipeline: {
        ast: { status: 'running', progress: 15 },
        gnn: { status: 'pending', progress: 0 },
        sae: { status: 'pending', progress: 0 },
        z3: { status: 'pending', progress: 0 }
      }
    });

    await recordAudit(req, 'scan.start', 'scan', scan._id, { projectId, scope });
    setImmediate(() => runScanJob(scan._id));

    res.status(201).json(scan);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', validateObjectId('id'), requireRole('admin', 'analyst'), async (req, res, next) => {
  try {
    const scan = await Scan.findById(req.params.id);
    if (!scan) return res.status(404).json({ error: 'Scan not found' });
    cancelScan(req.params.id);
    await recordAudit(req, 'scan.cancel', 'scan', scan._id);
    res.json({ message: 'Cancellation requested', id: scan._id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
