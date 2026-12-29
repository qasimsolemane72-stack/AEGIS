const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { executeHilMeasurement } = require('../services/hardwareBridge');

if (!isMainThread && parentPort) {
  executeHilMeasurement(workerData)
    .then((result) => parentPort.postMessage({ ok: true, result }))
    .catch((err) => parentPort.postMessage({ ok: false, error: err.message, code: err.code || null, status: err.status || 500 }));
}

function runHilInWorker(payload) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: payload });
    worker.once('message', (msg) => {
      if (msg.ok) resolve(msg.result);
      else {
        const err = new Error(msg.error || 'HIL worker failed');
        err.code = msg.code;
        err.status = msg.status || 500;
        reject(err);
      }
    });
    worker.once('error', reject);
  });
}

module.exports = { runHilInWorker };
