const express = require('express');
const { z } = require('zod');
const Finding = require('../models/Finding');
const Settings = require('../models/Settings');
const { requireRole } = require('../middleware/rbac');
const { validateBody, validateObjectId } = require('../middleware/validate');
const { runInWorker } = require('../services/workerPool');
const { buildCandidates } = require('../services/analyzer');
const { recordAudit } = require('../services/auditLogger');

const router = express.Router();

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const patchFindingSchema = z.object({
  status: z.enum(['open', 'accepted', 'false_positive', 'ignored', 'fixed']).optional(),
  suggestedFixCode: z.string().max(50000).optional(),
  fixSuggestion: z.string().max(2000).optional()
});

router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.severity) filter.severity = req.query.severity;
    if (req.query.status) filter.status = req.query.status;
    if (req.query.projectId) filter.projectId = req.query.projectId;
    if (req.query.scanId) filter.scanId = req.query.scanId;
    if (req.query.search) {
      const safePattern = new RegExp(escapeRegex(req.query.search), 'i');
      filter.$or = [
        { title: safePattern },
        { filePath: safePattern },
        { cwe: safePattern }
      ];
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const skip = (page - 1) * limit;
    const sortField = req.query.sort === 'confidence' ? { confidence: -1 } : { severityRank: 1, confidence: -1 };

    const [items, total] = await Promise.all([
      Finding.find(filter).sort(sortField).skip(skip).limit(limit),
      Finding.countDocuments(filter)
    ]);

    res.json({
      items,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) }
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', validateObjectId('id'), async (req, res, next) => {
  try {
    const finding = await Finding.findById(req.params.id);
    if (!finding) return res.status(404).json({ error: 'Finding not found' });
    res.json(finding);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', validateObjectId('id'), requireRole('admin', 'analyst'), validateBody(patchFindingSchema), async (req, res, next) => {
  try {
    const finding = await Finding.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!finding) return res.status(404).json({ error: 'Finding not found' });
    await recordAudit(req, 'finding.update', 'finding', finding._id, { status: finding.status });
    res.json(finding);
  } catch (err) {
    next(err);
  }
});

// Offload Z3 SMT verification to worker_threads
router.post('/:id/reverify', validateObjectId('id'), requireRole('admin', 'analyst'), async (req, res, next) => {
  try {
    const finding = await Finding.findById(req.params.id);
    if (!finding) return res.status(404).json({ error: 'Finding not found' });

    const settings = (await Settings.findOne({ key: 'global' })) || {};
    const maxAttempts = settings.maxReverifyAttempts || 3;
    const strictness = settings.z3Strictness || 'standard';

    if ((finding.reverifyAttempts || 0) >= maxAttempts) {
      return res.json({
        finding,
        escalated: true,
        maxAttempts,
        message: `Max re-verify attempts (${maxAttempts}) reached. Escalated to human reviewer.`
      });
    }

    const z3Res = await runInWorker('solveCweConstraint', {
      cwe: finding.cwe,
      codeSnippet: finding.codeSnippet,
      strictness,
      astContext: finding.astContext || {}
    });

    finding.reverifyAttempts = (finding.reverifyAttempts || 0) + 1;
    finding.z3Witness = z3Res.witness;
    finding.z3Status = z3Res.status;
    finding.confidence = z3Res.status === 'sat' ? 0.95 : 0.65;
    await finding.save();

    const escalated = finding.reverifyAttempts >= maxAttempts;
    await recordAudit(req, 'finding.reverify', 'finding', finding._id, {
      attempt: finding.reverifyAttempts,
      z3Status: z3Res.status
    });

    res.json({
      finding,
      escalated,
      maxAttempts,
      message: escalated
        ? `Max re-verify attempts (${maxAttempts}) reached. Escalate to human reviewer.`
        : `Z3 verification complete (${z3Res.status}) — attempt ${finding.reverifyAttempts}/${maxAttempts}.`
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/candidates', validateObjectId('id'), requireRole('admin', 'analyst'), async (req, res, next) => {
  try {
    const finding = await Finding.findById(req.params.id);
    if (!finding) return res.status(404).json({ error: 'Finding not found' });

    finding.candidateFixes = buildCandidates(finding);
    await finding.save();

    await recordAudit(req, 'finding.candidates.generate', 'finding', finding._id, {
      count: finding.candidateFixes.length
    });
    res.json(finding);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/candidates/:idx/verify', validateObjectId('id'), requireRole('admin', 'analyst'), async (req, res, next) => {
  try {
    const finding = await Finding.findById(req.params.id);
    if (!finding) return res.status(404).json({ error: 'Finding not found' });

    const idx = parseInt(req.params.idx, 10);
    if (Number.isNaN(idx) || !finding.candidateFixes || !finding.candidateFixes[idx]) {
      return res.status(400).json({ error: 'Invalid candidate index' });
    }

    const settings = (await Settings.findOne({ key: 'global' })) || {};
    const maxAttempts = settings.maxReverifyAttempts || 3;
    const strictness = settings.z3Strictness || 'standard';

    const verification = await runInWorker('verifyCandidatePatch', {
      finding: { cwe: finding.cwe, astContext: finding.astContext || {} },
      candidateCode: finding.candidateFixes[idx].code,
      strictness
    });

    finding.candidateFixes[idx].status = verification.passed ? 'passed' : 'failed';
    finding.candidateFixes[idx].z3Output = verification.z3Output;
    finding.reverifyAttempts = (finding.reverifyAttempts || 0) + 1;

    if (verification.passed) {
      finding.suggestedFixCode = finding.candidateFixes[idx].code;
      finding.status = 'accepted';
      finding.z3Status = 'unsat';
    }

    const escalated = !verification.passed && finding.reverifyAttempts >= maxAttempts;
    await finding.save();

    await recordAudit(req, 'finding.candidate.verify', 'finding', finding._id, {
      candidateIndex: idx,
      passed: verification.passed,
      escalated
    });

    res.json({
      finding,
      escalated,
      maxAttempts,
      message: escalated
        ? `Max re-verify attempts (${maxAttempts}) reached. Escalate to human reviewer.`
        : verification.passed
          ? 'Candidate passed Z3 verification (unsat — exploit path eliminated).'
          : 'Candidate failed Z3 verification (exploit condition remains satisfiable).'
    });
  } catch (err) {
    next(err);
  }
});

router.escapeRegex = escapeRegex;

module.exports = router;
