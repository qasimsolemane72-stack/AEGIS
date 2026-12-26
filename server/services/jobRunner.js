const EventEmitter = require('node:events');
const Scan = require('../models/Scan');
const Project = require('../models/Project');
const Finding = require('../models/Finding');
const Settings = require('../models/Settings');
const { runInWorker } = require('./workerPool');

const emitter = new EventEmitter();
emitter.setMaxListeners(100);

const activeJobs = new Map();

function emitUpdate(scanId, payload) {
  emitter.emit(`scan:${scanId}`, payload);
}

function subscribeScan(scanId, listener) {
  const key = `scan:${scanId}`;
  emitter.on(key, listener);
  return () => emitter.off(key, listener);
}

function cancelScan(scanId) {
  const state = activeJobs.get(String(scanId));
  if (state) state.cancelled = true;
}

async function runScanJob(scanId) {
  const idStr = String(scanId);
  const state = { cancelled: false };
  activeJobs.set(idStr, state);

  try {
    const scan = await Scan.findById(scanId);
    if (!scan) return;
    const project = await Project.findById(scan.projectId).lean();
    if (!project) {
      await Scan.findByIdAndUpdate(scanId, { status: 'failed', completedAt: new Date() });
      return;
    }

    await Project.findByIdAndUpdate(project._id, { status: 'scanning' });
    const settingsDoc = await Settings.findOne({ key: 'global' }).lean();
    const settings = settingsDoc || {};

    const stages = ['ast', 'gnn', 'sae', 'z3'];
    let analysisResult = null;

    for (let i = 0; i < stages.length; i++) {
      if (state.cancelled) {
        await Scan.findByIdAndUpdate(scanId, { status: 'cancelled', completedAt: new Date() });
        await Project.findByIdAndUpdate(project._id, { status: 'scanned' });
        emitUpdate(idStr, { type: 'cancelled', scanId: idStr });
        return;
      }

      const stage = stages[i];
      if (stage === 'ast') {
        // Offload CPU-bound Clang AST + Z3 WASM solver off the Express event loop
        analysisResult = await runInWorker('analyzeProject', {
          project: {
            _id: String(project._id),
            language: project.language,
            files: project.files || []
          },
          settings: {
            z3Strictness: settings.z3Strictness || 'standard'
          }
        });
      } else {
        await new Promise((r) => setTimeout(r, 200));
      }

      const update = {
        [`pipeline.${stage}.status`]: 'completed',
        [`pipeline.${stage}.progress`]: 100,
        [`pipeline.${stage}.completedAt`]: new Date()
      };
      if (i < stages.length - 1) {
        update[`pipeline.${stages[i + 1]}.status`] = 'running';
        update[`pipeline.${stages[i + 1]}.progress`] = 25;
      }

      const updated = await Scan.findByIdAndUpdate(scanId, update, { new: true });
      emitUpdate(idStr, { type: 'progress', scan: updated });
    }

    if (state.cancelled) {
      await Scan.findByIdAndUpdate(scanId, { status: 'cancelled', completedAt: new Date() });
      emitUpdate(idStr, { type: 'cancelled', scanId: idStr });
      return;
    }

    const createdFindings = [];
    for (const item of analysisResult.findings) {
      createdFindings.push(await Finding.create({ ...item, projectId: project._id, scanId }));
    }

    const completedScan = await Scan.findByIdAndUpdate(
      scanId,
      {
        status: 'completed',
        completedAt: new Date(),
        summary: analysisResult.summary
      },
      { new: true }
    );

    await Project.findByIdAndUpdate(project._id, {
      status: 'scanned',
      riskScore: analysisResult.summary.riskScore,
      lastScanId: scanId,
      updatedAt: Date.now()
    });

    emitUpdate(idStr, { type: 'completed', scan: completedScan, findingsCount: createdFindings.length });
  } catch (err) {
    console.error('[jobRunner] scan failed:', err.message);
    await Scan.findByIdAndUpdate(scanId, { status: 'failed', completedAt: new Date() }).catch(() => {});
    emitUpdate(idStr, { type: 'failed', error: err.message });
  } finally {
    activeJobs.delete(idStr);
  }
}

module.exports = {
  runScanJob,
  cancelScan,
  subscribeScan
};
