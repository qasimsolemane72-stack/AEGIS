const express = require('express');
const { z } = require('zod');
const WCET = require('../models/WCET');
const Project = require('../models/Project');
const { requireRole } = require('../middleware/rbac');
const { validateBody } = require('../middleware/validate');
const { estimateProjectWCET } = require('../services/wcetEstimator');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const runWcetSchema = z.object({
  projectId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId'),
  architecture: z.enum(['x86_64', 'armv8', 'armv7', 'riscv64', 'powerpc']).default('x86_64')
});

router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.projectId) filter.projectId = req.query.projectId;
    const results = await WCET.find(filter).sort({ createdAt: -1 });
    res.json(results);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRole('admin', 'analyst'), validateBody(runWcetSchema), async (req, res, next) => {
  try {
    const { projectId, architecture } = req.body;
    const project = await Project.findById(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const estimated = estimateProjectWCET(project, architecture);
    const wcet = await WCET.create({
      projectId,
      ...estimated
    });

    await recordAudit(req, 'wcet.run', 'wcet', wcet._id, {
      projectId,
      architecture,
      overallStatus: wcet.overallStatus
    });

    res.status(201).json(wcet);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
