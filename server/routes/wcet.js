const express = require('express');
const { z } = require('zod');
const WCET = require('../models/WCET');
const Project = require('../models/Project');
const Finding = require('../models/Finding');
const Transpilation = require('../models/Transpilation');
const { requireRole } = require('../middleware/rbac');
const { validateBody } = require('../middleware/validate');
const { estimateProjectWCET } = require('../services/wcetEstimator');
const { detectHardwareBoard, subscribeHil } = require('../services/hardwareBridge');
const { runHilInWorker } = require('../workers/hilWorker');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const runWcetSchema = z.object({
  projectId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId'),
  architecture: z.enum(['x86_64', 'armv8', 'armv7', 'riscv64', 'powerpc']).default('x86_64')
});

const runHilSchema = z.object({
  projectId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId'),
  findingId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  transpilationId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional()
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

router.get('/hil/status', async (req, res, next) => {
  try {
    const status = await detectHardwareBoard();
    res.json(status);
  } catch (err) {
    next(err);
  }
});

router.get('/hil/stream/:runId', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const unsubscribe = subscribeHil(req.params.runId, (payload) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    if (payload.type === 'hil_completed' || payload.type === 'fallback' || payload.type === 'HIL_WATCHDOG_TIMEOUT') {
      unsubscribe();
      res.end();
    }
  });

  req.on('close', () => unsubscribe());
});

router.post('/', requireRole('admin', 'analyst'), validateBody(runWcetSchema), async (req, res, next) => {
  try {
    const { projectId, architecture } = req.body;
    const project = await Project.findById(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const estimated = estimateProjectWCET(project, architecture);
    const staticHeuristicCycles = (estimated.functions || []).reduce(
      (max, fn) => Math.max(max, fn.wcetCycles || 0),
      0
    );

    const wcet = await WCET.create({
      projectId,
      mode: 'software_simulated',
      timingMethod: 'STATIC_HEURISTIC',
      staticHeuristicCycles,
      hilObservedMaxUs: null,
      hilObservedJitterUs: null,
      hardwareAttestation: null,
      ...estimated
    });

    await recordAudit(req, 'wcet.run', 'wcet', wcet._id, {
      projectId,
      architecture,
      mode: wcet.mode,
      overallStatus: wcet.overallStatus
    });

    res.status(201).json(wcet);
  } catch (err) {
    next(err);
  }
});

router.post('/hil', requireRole('admin', 'analyst'), validateBody(runHilSchema), async (req, res, next) => {
  try {
    const { projectId, findingId, transpilationId } = req.body;
    const project = await Project.findById(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const [finding, transpilation] = await Promise.all([
      findingId ? Finding.findById(findingId) : Finding.findOne({ projectId, z3Status: 'unsat' }).sort({ updatedAt: -1 }),
      transpilationId ? Transpilation.findById(transpilationId) : Transpilation.findOne({ projectId }).sort({ updatedAt: -1 })
    ]);

    const staticEstimate = estimateProjectWCET(project, 'riscv64');
    const cSource = (project.files || []).map((f) => f.content || '').join('\n');
    const z3Status = finding?.z3Status || 'unknown';
    const z3Witness = finding?.z3Witness || '';
    const rustCode = transpilation?.rustCode || '';

    const hilResult = await runHilInWorker({
      cSource,
      z3Witness,
      z3Status,
      rustCode,
      staticEstimate
    });

    const wcet = await WCET.create({
      projectId,
      architecture: 'riscv64',
      mode: hilResult.mode,
      timingMethod: hilResult.timingMethod,
      staticHeuristicCycles: hilResult.staticHeuristicCycles,
      hilObservedMaxUs: hilResult.hilObservedMaxUs,
      hilObservedJitterUs: hilResult.hilObservedJitterUs,
      hardwareAttestation: hilResult.hardwareAttestation,
      functions: staticEstimate.functions,
      overallStatus: staticEstimate.overallStatus
    });

    await recordAudit(req, 'wcet.hil.run', 'wcet', wcet._id, {
      mode: hilResult.mode,
      timingMethod: hilResult.timingMethod,
      hilObservedMaxUs: hilResult.hilObservedMaxUs,
      hardwareAttestation: hilResult.hardwareAttestation
    });

    res.status(201).json({ wcet, fallbackReason: hilResult.fallbackReason });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
