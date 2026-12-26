const { parentPort } = require('node:worker_threads');
const { analyzeProject } = require('../services/analyzer');
const { solveCweConstraint, verifyCandidatePatch } = require('../services/z3Verifier');
const { runTranspilationPipeline } = require('../services/transpiler');
const { runDifferentialTest } = require('../services/differentialTester');

parentPort.on('message', async ({ id, task, payload }) => {
  try {
    let result;
    switch (task) {
      case 'analyzeProject':
        result = await analyzeProject(payload.project, payload.settings);
        break;
      case 'solveCweConstraint':
        result = await solveCweConstraint(payload);
        break;
      case 'verifyCandidatePatch':
        result = await verifyCandidatePatch(payload.finding, payload.candidateCode, payload.strictness);
        break;
      case 'runTranspilationPipeline':
        result = await runTranspilationPipeline(payload);
        break;
      case 'runDifferentialTest':
        result = await runDifferentialTest(payload);
        break;
      default:
        throw new Error(`Unknown worker task: ${task}`);
    }
    parentPort.postMessage({ id, ok: true, result });
  } catch (err) {
    parentPort.postMessage({ id, ok: false, error: err.message || 'Worker execution failed' });
  }
});
