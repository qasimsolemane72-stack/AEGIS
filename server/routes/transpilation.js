const express = require('express');
const { z } = require('zod');
const Transpilation = require('../models/Transpilation');
const { requireRole } = require('../middleware/rbac');
const { validateBody, validateObjectId } = require('../middleware/validate');
const { checkRustWithCompiler } = require('../services/transpiler');
const { runInWorker } = require('../services/workerPool');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

const createTranspilationSchema = z.object({
  projectId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid projectId'),
  findingId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  sourceFile: z.string().trim().min(1).max(300),
  sourceLanguage: z.enum(['c', 'cpp']).default('c'),
  sourceCode: z.string().max(256 * 1024).default('')
});

const patchTranspilationSchema = z.object({
  rustCode: z.string().max(256 * 1024).optional(),
  status: z.enum(['queued', 'processing', 'completed', 'failed', 'accepted', 'rejected']).optional()
});

router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.projectId) filter.projectId = req.query.projectId;
    const items = await Transpilation.find(filter).sort({ createdAt: -1 });
    res.json(items);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', validateObjectId('id'), async (req, res, next) => {
  try {
    const item = await Transpilation.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Not found' });
    res.json(item);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRole('admin', 'analyst'), validateBody(createTranspilationSchema), async (req, res, next) => {
  try {
    const { projectId, findingId, sourceFile, sourceLanguage, sourceCode } = req.body;
    const item = await Transpilation.create({
      projectId,
      findingId,
      sourceFile,
      sourceLanguage,
      sourceCode,
      status: 'processing',
      progress: 25
    });

    await recordAudit(req, 'transpilation.start', 'transpilation', item._id, { sourceFile });

    // Offload transpilation + rustc borrow check to worker_threads
    setImmediate(async () => {
      try {
        const result = await runInWorker('runTranspilationPipeline', { sourceCode, sourceFile });
        await Transpilation.findByIdAndUpdate(item._id, {
          status: 'completed',
          progress: 100,
          rustCode: result.rustCode,
          repairs: result.repairs,
          ffiShim: result.ffiShim,
          unsupportedConstructs: result.unsupportedConstructs,
          borrowCheckerStatus: result.borrowCheckerStatus,
          borrowCheckerErrors: result.borrowCheckerErrors,
          compilerEngine: result.compilerEngine,
          updatedAt: Date.now()
        });
      } catch (err) {
        await Transpilation.findByIdAndUpdate(item._id, {
          status: 'failed',
          borrowCheckerStatus: 'fail',
          borrowCheckerErrors: [err.message]
        }).catch(() => {});
      }
    });

    res.status(201).json(item);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/differential-test', validateObjectId('id'), requireRole('admin', 'analyst'), async (req, res, next) => {
  try {
    const item = await Transpilation.findById(req.params.id);
    if (!item) return res.status(404).json({ error: 'Not found' });

    const differentialResult = await runInWorker('runDifferentialTest', {
      sourceCode: item.sourceCode || '',
      rustCode: item.rustCode || ''
    });

    item.differentialResult = differentialResult;
    await item.save();

    await recordAudit(req, 'transpilation.differential_test', 'transpilation', item._id, {
      mode: differentialResult.mode,
      compiled: differentialResult.compiled
    });

    res.json({ item, differentialResult });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', validateObjectId('id'), requireRole('admin', 'analyst'), validateBody(patchTranspilationSchema), async (req, res, next) => {
  try {
    const update = { ...req.body, updatedAt: Date.now() };
    if (req.body.rustCode !== undefined) {
      const check = await checkRustWithCompiler(req.body.rustCode);
      if (check.available) {
        update.borrowCheckerStatus = check.status;
        update.borrowCheckerErrors = check.errors;
        update.compilerEngine = 'rustc-2021-sandboxed';
      }
    }

    const item = await Transpilation.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!item) return res.status(404).json({ error: 'Not found' });
    await recordAudit(req, 'transpilation.update', 'transpilation', item._id, { status: item.status });
    res.json(item);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
