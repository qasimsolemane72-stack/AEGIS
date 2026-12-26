const { Worker } = require('node:worker_threads');
const os = require('node:os');
const path = require('node:path');

const WORKER_SCRIPT = path.join(__dirname, '../workers/analysisWorker.js');
const MAX_WORKERS = Math.max(2, Math.min(4, os.cpus().length || 2));

class WorkerPool {
  constructor(size = MAX_WORKERS) {
    this.size = size;
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.seq = 0;
  }

  _acquireWorker() {
    if (this.idle.length > 0) {
      return this.idle.pop();
    }
    if (this.workers.length < this.size) {
      const worker = new Worker(WORKER_SCRIPT);
      worker.unref();
      this.workers.push(worker);
      worker.on('exit', () => {
        this.workers = this.workers.filter((w) => w !== worker);
        this.idle = this.idle.filter((w) => w !== worker);
      });
      return worker;
    }
    return null;
  }

  run(task, payload, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const job = { id: ++this.seq, task, payload, resolve, reject, timeoutMs };
      const worker = this._acquireWorker();
      if (worker) {
        this._dispatch(worker, job);
      } else {
        this.queue.push(job);
      }
    });
  }

  _dispatch(worker, job) {
    worker.ref();
    let settled = false;

    const cleanup = () => {
      worker.off('message', onMessage);
      worker.off('error', onError);
      clearTimeout(timer);
    };

    const release = () => {
      const nextJob = this.queue.shift();
      if (nextJob) {
        this._dispatch(worker, nextJob);
      } else {
        worker.unref();
        this.idle.push(worker);
      }
    };

    const onMessage = (msg) => {
      if (msg.id !== job.id || settled) return;
      settled = true;
      cleanup();
      release();
      if (msg.ok) job.resolve(msg.result);
      else job.reject(new Error(msg.error));
    };

    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      this.workers = this.workers.filter((w) => w !== worker);
      job.reject(err);
      const nextJob = this.queue.shift();
      if (nextJob) {
        const replacement = this._acquireWorker();
        if (replacement) this._dispatch(replacement, nextJob);
        else this.queue.unshift(nextJob);
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      worker.terminate().catch(() => {});
      this.workers = this.workers.filter((w) => w !== worker);
      job.reject(new Error(`Worker task '${job.task}' timed out after ${job.timeoutMs}ms`));
    }, job.timeoutMs);

    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.postMessage({ id: job.id, task: job.task, payload: job.payload });
  }

  async shutdown() {
    const all = [...this.workers];
    this.workers = [];
    this.idle = [];
    await Promise.all(all.map((w) => w.terminate().catch(() => {})));
  }
}

const pool = new WorkerPool();

module.exports = {
  runInWorker: (task, payload, timeoutMs) => pool.run(task, payload, timeoutMs),
  shutdownPool: () => pool.shutdown(),
  getPoolStats: () => ({ maxWorkers: pool.size, activeWorkers: pool.workers.length, queuedJobs: pool.queue.length })
};
