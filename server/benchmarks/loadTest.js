const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../models/User');
const { app } = require('../server');
const { shutdownPool } = require('../services/workerPool');

function requestJson(server, method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: addr.port,
        path,
        method,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers
        }
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          let parsed = null;
          try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = raw; }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function main() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    await User.create({
      username: 'bench_analyst',
      passwordHash: await User.hashPassword('bench12345'),
      role: 'analyst'
    });
    const login = await requestJson(server, 'POST', '/api/auth/login', {
      body: { username: 'bench_analyst', password: 'bench12345' }
    });
    const auth = { Authorization: `Bearer ${login.body.token}` };

    const proj = await requestJson(server, 'POST', '/api/projects', {
      headers: auth,
      body: {
        name: 'LoadTest Firmware',
        rootPath: '/opt/loadtest',
        language: 'c',
        files: [{
          path: 'src/load.c',
          name: 'load.c',
          language: 'c',
          content: 'void tx(char *d, const char *s, int n) {\n  char b[32];\n  memcpy(b, s, n);\n  free(d);\n  *d = 1;\n}\n'
        }]
      }
    });
    const projectId = proj.body._id;

    const healthLatencies = [];
    let healthErrors = 0;
    let polling = true;

    const poller = (async () => {
      while (polling) {
        const t0 = performance.now();
        try {
          const h = await requestJson(server, 'GET', '/api/health');
          if (h.status !== 200) healthErrors++;
          healthLatencies.push(performance.now() - t0);
        } catch {
          healthErrors++;
        }
        await new Promise((r) => setTimeout(r, 15));
      }
    })();

    // Dispatch 20 concurrent POST /api/scans requests
    const scanResponses = await Promise.all(
      Array.from({ length: 20 }, () =>
        requestJson(server, 'POST', '/api/scans', {
          headers: auth,
          body: { projectId, scope: 'full' }
        })
      )
    );

    const scanIds = scanResponses.filter((r) => r.status === 201).map((r) => r.body._id);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const states = await Promise.all(
        scanIds.map((id) => requestJson(server, 'GET', `/api/scans/${id}`, { headers: auth }))
      );
      if (states.every((s) => s.body.status === 'completed' || s.body.status === 'failed')) {
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }

    polling = false;
    await poller;

    healthLatencies.sort((a, b) => a - b);
    const p50 = healthLatencies[Math.floor(healthLatencies.length * 0.5)] || 0;
    const p95 = healthLatencies[Math.floor(healthLatencies.length * 0.95)] || 0;

    console.log(JSON.stringify({
      concurrentScansDispatched: 20,
      scansAccepted201: scanIds.length,
      healthSamples: healthLatencies.length,
      healthErrors,
      healthP50Ms: Number(p50.toFixed(2)),
      healthP95Ms: Number(p95.toFixed(2))
    }, null, 2));
  } finally {
    await shutdownPool();
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongod.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
