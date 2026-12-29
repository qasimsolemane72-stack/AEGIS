const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User');
const Project = require('../models/Project');
const Scan = require('../models/Scan');
const Finding = require('../models/Finding');
const Transpilation = require('../models/Transpilation');
const AuditLog = require('../models/AuditLog');
const { app } = require('../server');
const {
  assertPreFlashGate,
  detectHardwareBoard,
  executeHilMeasurement,
  acquireBoardLock,
  subscribeHil
} = require('../services/hardwareBridge');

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

test('detectHardwareBoard defaults to reproducible software_simulated mode', async () => {
  const prev = process.env.AEGIS_HIL_ENABLED;
  delete process.env.AEGIS_HIL_ENABLED;
  try {
    const status = await detectHardwareBoard();
    assert.equal(status.hilEnabled, false);
    assert.equal(status.detected, false);
    assert.equal(status.mode, 'software_simulated');
  } finally {
    if (prev !== undefined) process.env.AEGIS_HIL_ENABLED = prev;
  }
});

test('assertPreFlashGate enforces Z3 unsat, #![forbid(unsafe_code)], and sandbox denylist', () => {
  assert.throws(
    () => assertPreFlashGate({ z3Status: 'sat', rustCode: '#![forbid(unsafe_code)]\npub fn f() {}' }),
    /must be unsat/
  );
  assert.throws(
    () => assertPreFlashGate({ z3Status: 'unsat', rustCode: 'pub fn f() {}' }),
    /forbid\(unsafe_code\)/
  );
  assert.throws(
    () => assertPreFlashGate({ z3Status: 'unsat', rustCode: '#![forbid(unsafe_code)]\nconst S: &str = include_str!("/etc/passwd");' }),
    /include_str!/
  );
  assert.doesNotThrow(() =>
    assertPreFlashGate({ z3Status: 'unsat', rustCode: '#![forbid(unsafe_code)]\npub fn f() {}' })
  );
});

test('executeHilMeasurement falls back cleanly when hardware is absent and records silicon attestation when present', async () => {
  const staticEstimate = {
    architecture: 'riscv64',
    overallStatus: 'pass',
    functions: [{ functionName: 'rx', filePath: 'src/rx.c', wcetCycles: 2400, deadlineCycles: 3200, status: 'pass', margin: 800 }]
  };

  const fallback = await executeHilMeasurement({
    z3Status: 'unsat',
    rustCode: '#![forbid(unsafe_code)]\npub fn rx() {}',
    staticEstimate,
    boardProbeOverride: { detected: false, mode: 'software_simulated', reason: 'No USB board attached' }
  });
  assert.equal(fallback.mode, 'software_simulated');
  assert.equal(fallback.timingMethod, 'STATIC_HEURISTIC');
  assert.equal(fallback.staticHeuristicCycles, 2400);
  assert.equal(fallback.hilObservedMaxUs, null);
  assert.equal(fallback.hardwareAttestation, null);

  const silicon = await executeHilMeasurement({
    runId: 'test-run-1',
    cSource: 'void rx() {}',
    z3Witness: '(check-sat) ; -> unsat',
    z3Status: 'unsat',
    rustCode: '#![forbid(unsafe_code)]\npub fn rx() {}',
    staticEstimate,
    boardProbeOverride: {
      detected: true,
      mode: 'hil_silicon',
      port: '/dev/ttyACM0',
      mockSiliconRunner: async () => ({
        hilObservedMaxUs: 19,
        hilObservedJitterUs: 2,
        deviceId: 'esp32c3:atecc608b-01',
        publicKeyFingerprint: 'a1b2c3d4e5f60708',
        signatureHex: 'deadbeefcafebabe',
        physicalSignOff: true
      })
    }
  });
  assert.equal(silicon.mode, 'hil_silicon');
  assert.equal(silicon.timingMethod, 'OBSERVED_HIGH_WATER_MARK');
  assert.equal(silicon.staticHeuristicCycles, 2400);
  assert.equal(silicon.hilObservedMaxUs, 19);
  assert.equal(silicon.hilObservedJitterUs, 2);
  assert.equal(silicon.hardwareAttestation.physicalSignOff, true);
  assert.match(silicon.hardwareAttestation.digestSha256, /^[a-f0-9]{64}$/);
});

test('acquireBoardLock serializes concurrent HIL board accesses and WDT emits HIL_WATCHDOG_TIMEOUT', async () => {
  let active = 0;
  let maxConcurrent = 0;
  await Promise.all(
    [1, 2, 3].map(() =>
      acquireBoardLock(async () => {
        active++;
        maxConcurrent = Math.max(maxConcurrent, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
      })
    )
  );
  assert.equal(maxConcurrent, 1);

  const events = [];
  const unsub = subscribeHil('wdt-run', (ev) => events.push(ev));
  await assert.rejects(
    () =>
      executeHilMeasurement({
        runId: 'wdt-run',
        z3Status: 'unsat',
        rustCode: '#![forbid(unsafe_code)]\npub fn loop_fn() {}',
        staticEstimate: { functions: [{ wcetCycles: 1000 }] },
        boardProbeOverride: {
          detected: true,
          mode: 'hil_silicon',
          port: '/dev/ttyACM0',
          watchdogMs: 50,
          mockSiliconRunner: () => new Promise(() => {}) // simulate infinite loop
        }
      }),
    /HIL_WATCHDOG_TIMEOUT/
  );
  unsub();
  assert.ok(events.some((e) => e.type === 'HIL_WATCHDOG_TIMEOUT'));
});

test('HIL endpoint enforces pre-flash gate, software fallback, and PRE_CERTIFICATION_ARTIFACT report invariant', async (t) => {
  const externalUri = process.env.AEGIS_TEST_MONGO_URI;
  const mongod = externalUri ? null : await MongoMemoryServer.create();
  await mongoose.connect(externalUri || mongod.getUri());
  if (externalUri) {
    await mongoose.connection.dropDatabase();
  }
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (externalUri && mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
  });

  await User.create({
    username: 'hil_analyst',
    passwordHash: await User.hashPassword('hilpass123'),
    role: 'analyst'
  });
  const login = await requestJson(server, 'POST', '/api/auth/login', {
    body: { username: 'hil_analyst', password: 'hilpass123' }
  });
  const auth = { Authorization: `Bearer ${login.body.token}` };

  const project = await Project.create({
    name: 'HIL Avionics',
    rootPath: '/opt/hil',
    language: 'c',
    files: [{ path: 'src/main.c', name: 'main.c', language: 'c', content: 'void step(int n) { return; }\n' }]
  });
  const scan = await Scan.create({ projectId: project._id, status: 'completed' });
  const finding = await Finding.create({
    scanId: scan._id,
    projectId: project._id,
    filePath: 'src/main.c',
    severity: 'critical',
    cwe: 'CWE-119',
    title: 'Buffer copy',
    z3Status: 'sat',
    z3Witness: '(check-sat) ; -> sat'
  });
  const trans = await Transpilation.create({
    projectId: project._id,
    sourceFile: 'src/main.c',
    rustCode: '#![forbid(unsafe_code)]\npub fn step() -> Result<(), &\'static str> { Ok(()) }',
    status: 'completed'
  });

  // Pre-flash gate blocks while z3Status is still sat
  const blocked = await requestJson(server, 'POST', '/api/wcet/hil', {
    headers: auth,
    body: { projectId: String(project._id), findingId: String(finding._id), transpilationId: String(trans._id) }
  });
  assert.equal(blocked.status, 400);
  assert.match(blocked.body.error, /unsat/);

  // Mark finding unsat -> succeeds cleanly in software_simulated fallback mode
  finding.z3Status = 'unsat';
  await finding.save();

  const hilRes = await requestJson(server, 'POST', '/api/wcet/hil', {
    headers: auth,
    body: { projectId: String(project._id), findingId: String(finding._id), transpilationId: String(trans._id) }
  });
  assert.equal(hilRes.status, 201);
  assert.equal(hilRes.body.wcet.mode, 'software_simulated');
  assert.equal(hilRes.body.wcet.hardwareAttestation, null);

  // Compliance report must strictly emit PRE_CERTIFICATION_ARTIFACT (never CERTIFIED/COMPLIANT)
  const reportRes = await requestJson(server, 'POST', '/api/reports/generate', {
    headers: auth,
    body: { projectId: String(project._id), template: 'defense', format: 'json' }
  });
  assert.equal(reportRes.status, 200);
  assert.equal(reportRes.body.complianceStatus, 'PRE_CERTIFICATION_ARTIFACT');
  assert.match(reportRes.body.certificationDisclaimer, /Not a formally qualified certification tool/);
  assert.equal(reportRes.body.timingAndHardware.mode, 'software_simulated');
  assert.ok((await AuditLog.countDocuments({ action: 'wcet.hil.run' })) >= 1);
});
