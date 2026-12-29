const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User');
const Finding = require('../models/Finding');
const Scan = require('../models/Scan');
const { app } = require('../server');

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

test('Full end-to-end authenticated DB lifecycle (RBAC, AST+Z3 scan, candidates, Rust repairs, WCET, cascade delete)', async (t) => {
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

  // Health reports 200 when connected
  const health = await requestJson(server, 'GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.mongo, 'connected');

  // Create admin + analyst + viewer directly, and verify self-registration defaults to least-privilege viewer
  await User.create([
    { username: 'admin_e2e', passwordHash: await User.hashPassword('secret123'), role: 'admin' },
    { username: 'analyst_seed', passwordHash: await User.hashPassword('secret123'), role: 'analyst' },
    { username: 'viewer_e2e', passwordHash: await User.hashPassword('secret123'), role: 'viewer' }
  ]);

  const adminLogin = await requestJson(server, 'POST', '/api/auth/login', {
    body: { username: 'admin_e2e', password: 'secret123' }
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.body.token;

  const analystLogin = await requestJson(server, 'POST', '/api/auth/login', {
    body: { username: 'analyst_seed', password: 'secret123' }
  });
  const analystToken = analystLogin.body.token;

  const selfReg = await requestJson(server, 'POST', '/api/auth/register', {
    body: { username: 'self_reg_user', password: 'password123' }
  });
  assert.equal(selfReg.status, 201);
  assert.equal(selfReg.body.user.role, 'viewer');
  const viewerToken = selfReg.body.token;

  // ALLOW_SELF_REGISTER=false blocks registration
  process.env.ALLOW_SELF_REGISTER = 'false';
  const blockedReg = await requestJson(server, 'POST', '/api/auth/register', {
    body: { username: 'blocked_user', password: 'password123' }
  });
  assert.equal(blockedReg.status, 403);
  delete process.env.ALLOW_SELF_REGISTER;

  // Viewer cannot create projects (RBAC 403)
  const viewerProj = await requestJson(server, 'POST', '/api/projects', {
    headers: { Authorization: `Bearer ${viewerToken}` },
    body: { name: 'Blocked', rootPath: '/opt/blocked', language: 'c' }
  });
  assert.equal(viewerProj.status, 403);

  // Analyst creates project with real vulnerable C code
  const createProj = await requestJson(server, 'POST', '/api/projects', {
    headers: { Authorization: `Bearer ${analystToken}` },
    body: {
      name: 'Avionics Flight Loop',
      rootPath: '/opt/avionics',
      language: 'c',
      files: [{
        path: 'src/telemetry.c',
        name: 'telemetry.c',
        language: 'c',
        content: 'void tx(char *dst, const char *src, int len) {\n  memcpy(dst, src, len);\n}\n'
      }]
    }
  });
  assert.equal(createProj.status, 201);
  const projectId = createProj.body._id;

  // Analyst cannot update global settings (admin-only 403)
  const analystSettings = await requestJson(server, 'PUT', '/api/settings', {
    headers: { Authorization: `Bearer ${analystToken}` },
    body: { z3Strictness: 'strict' }
  });
  assert.equal(analystSettings.status, 403);

  // Admin updates settings
  const adminSettings = await requestJson(server, 'PUT', '/api/settings', {
    headers: { Authorization: `Bearer ${adminToken}` },
    body: { z3Strictness: 'strict', maxReverifyAttempts: 4 }
  });
  assert.equal(adminSettings.status, 200);
  assert.equal(adminSettings.body.maxReverifyAttempts, 4);

  // Start scan and wait for async Z3/AST completion
  const startScanRes = await requestJson(server, 'POST', '/api/scans', {
    headers: { Authorization: `Bearer ${analystToken}` },
    body: { projectId, scope: 'full' }
  });
  assert.equal(startScanRes.status, 201);
  const scanId = startScanRes.body._id;

  let scanDoc = null;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const poll = await requestJson(server, 'GET', `/api/scans/${scanId}`, {
      headers: { Authorization: `Bearer ${analystToken}` }
    });
    if (poll.body.status === 'completed') {
      scanDoc = poll.body;
      break;
    }
  }
  assert.ok(scanDoc, 'Scan should complete');
  assert.ok(scanDoc.summary.totalFindings >= 1);

  // Findings list + Z3 candidate verification
  const findingsRes = await requestJson(server, 'GET', `/api/findings?projectId=${projectId}`, {
    headers: { Authorization: `Bearer ${analystToken}` }
  });
  assert.equal(findingsRes.status, 200);
  assert.ok(findingsRes.body.items.length >= 1);
  const findingId = findingsRes.body.items[0]._id;

  const verifyPass = await requestJson(server, 'POST', `/api/findings/${findingId}/candidates/0/verify`, {
    headers: { Authorization: `Bearer ${analystToken}` }
  });
  assert.equal(verifyPass.status, 200);
  assert.equal(verifyPass.body.finding.candidateFixes[0].status, 'passed');
  assert.equal(verifyPass.body.finding.status, 'accepted');

  // Transpilation with structured repairs[]
  const transRes = await requestJson(server, 'POST', '/api/transpilation', {
    headers: { Authorization: `Bearer ${analystToken}` },
    body: {
      projectId,
      sourceFile: 'src/telemetry.c',
      sourceLanguage: 'c',
      sourceCode: 'void tx(char *dst, const char *src, int len) {\n  memcpy(dst, src, len);\n}\n'
    }
  });
  assert.equal(transRes.status, 201);
  const transId = transRes.body._id;

  let transDoc = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const poll = await requestJson(server, 'GET', `/api/transpilation/${transId}`, {
      headers: { Authorization: `Bearer ${analystToken}` }
    });
    if (poll.body.status === 'completed') {
      transDoc = poll.body;
      break;
    }
  }
  assert.ok(transDoc, 'Transpilation should complete');
  assert.match(transDoc.rustCode, /copy_from_slice/);
  assert.ok(Array.isArray(transDoc.repairs) && transDoc.repairs.length >= 1);
  assert.match(transDoc.ffiShim, /extern "C"/);

  // Differential behavioral equivalence check
  const diffRes = await requestJson(server, 'POST', `/api/transpilation/${transId}/differential-test`, {
    headers: { Authorization: `Bearer ${analystToken}` }
  });
  assert.equal(diffRes.status, 200);
  assert.equal(diffRes.body.differentialResult.compiled, true);

  // WCET real function extraction
  const wcetRes = await requestJson(server, 'POST', '/api/wcet', {
    headers: { Authorization: `Bearer ${analystToken}` },
    body: { projectId, architecture: 'armv8' }
  });
  assert.equal(wcetRes.status, 201);
  assert.equal(wcetRes.body.functions[0].functionName, 'tx');

  // Dashboard reflects live data + Audit logs recorded
  const dashRes = await requestJson(server, 'GET', '/api/dashboard', {
    headers: { Authorization: `Bearer ${viewerToken}` }
  });
  assert.equal(dashRes.status, 200);
  assert.ok(dashRes.body.wcetCompliance > 0);

  const auditRes = await requestJson(server, 'GET', '/api/audit', {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.body.length >= 5);

  // Analyst cannot delete project (403); Admin cascade deletes
  const analystDel = await requestJson(server, 'DELETE', `/api/projects/${projectId}`, {
    headers: { Authorization: `Bearer ${analystToken}` }
  });
  assert.equal(analystDel.status, 403);

  const adminDel = await requestJson(server, 'DELETE', `/api/projects/${projectId}`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(adminDel.status, 200);
  assert.equal(await Finding.countDocuments({ projectId }), 0);
  assert.equal(await Scan.countDocuments({ projectId }), 0);
});
