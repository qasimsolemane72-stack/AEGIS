const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const { getJwtSecret } = require('../config/jwt');
const { authRequired, authOptional } = require('../middleware/auth');
const errorHandler = require('../middleware/errorHandler');
const Finding = require('../models/Finding');
const findingsRouter = require('../routes/findings');
const reportsRouter = require('../routes/reports');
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
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('getJwtSecret enforces strong secret in production and allows dev fallback', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;

  try {
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_SECRET;
    assert.equal(getJwtSecret(), 'dev-secret-local-only');

    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    assert.throws(() => getJwtSecret(), /JWT_SECRET must be configured/);

    process.env.JWT_SECRET = 'change-this-to-a-long-random-string-in-production';
    assert.throws(() => getJwtSecret(), /JWT_SECRET must be configured/);

    process.env.JWT_SECRET = 'short';
    assert.throws(() => getJwtSecret(), /JWT_SECRET must be configured/);

    process.env.JWT_SECRET = 'super-strong-production-secret-key-2026';
    assert.equal(getJwtSecret(), 'super-strong-production-secret-key-2026');
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});

test('authRequired rejects missing or invalid tokens and accepts valid JWT', () => {
  const makeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => { res.body = data; return res; };
    return res;
  };

  // Missing header
  const res1 = makeRes();
  let nextCalled = false;
  authRequired({ headers: {} }, res1, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res1.statusCode, 401);

  // Invalid token
  const res2 = makeRes();
  authRequired({ headers: { authorization: 'Bearer invalid.token.here' } }, res2, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res2.statusCode, 401);

  // Valid token
  const token = jwt.sign({ id: 'u1', username: 'admin', role: 'admin' }, getJwtSecret());
  const req3 = { headers: { authorization: `Bearer ${token}` } };
  const res3 = makeRes();
  authRequired(req3, res3, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req3.user.username, 'admin');
});

test('authOptional attaches user when valid and continues when missing', () => {
  const req1 = { headers: {} };
  let called = false;
  authOptional(req1, {}, () => { called = true; });
  assert.equal(called, true);
  assert.equal(req1.user, undefined);

  const token = jwt.sign({ id: 'u2', username: 'analyst', role: 'analyst' }, getJwtSecret());
  const req2 = { headers: { authorization: `Bearer ${token}` } };
  called = false;
  authOptional(req2, {}, () => { called = true; });
  assert.equal(called, true);
  assert.equal(req2.user.username, 'analyst');
});

test('errorHandler masks 500 errors in production', () => {
  const prevEnv = process.env.NODE_ENV;
  const origConsoleError = console.error;
  console.error = () => {};

  try {
    const makeRes = () => {
      const res = { statusCode: 200, body: null };
      res.status = (code) => { res.statusCode = code; return res; };
      res.json = (data) => { res.body = data; return res; };
      return res;
    };

    process.env.NODE_ENV = 'production';
    const resProd = makeRes();
    errorHandler(new Error('Sensitive DB error'), {}, resProd, () => {});
    assert.equal(resProd.statusCode, 500);
    assert.deepEqual(resProd.body, { error: 'Internal server error' });

    const resClient = makeRes();
    const err400 = new Error('Bad input');
    err400.status = 400;
    errorHandler(err400, {}, resClient, () => {});
    assert.equal(resClient.statusCode, 400);
    assert.deepEqual(resClient.body, { error: 'Bad input' });
  } finally {
    process.env.NODE_ENV = prevEnv;
    console.error = origConsoleError;
  }
});

test('Finding model defines ordered SEVERITY_RANK', () => {
  assert.deepEqual(Finding.SEVERITY_RANK, {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
    info: 4
  });
});

test('HTTP routes enforce security headers, auth, and validation', async (t) => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  // Root & health endpoints
  const rootRes = await requestJson(server, 'GET', '/');
  assert.equal(rootRes.status, 200);
  assert.match(rootRes.body.message, /AEGIS/);
  assert.equal(rootRes.headers['x-content-type-options'], 'nosniff');

  const healthRes = await requestJson(server, 'GET', '/api/health');
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.body.status, 'ok');
  assert.equal(healthRes.body.mode, 'air-gapped');

  // Protected routes reject unauthenticated requests
  for (const endpoint of ['/api/projects', '/api/findings', '/api/dashboard', '/api/settings', '/api/scans']) {
    const res = await requestJson(server, 'GET', endpoint);
    assert.equal(res.status, 401, `${endpoint} should require authentication`);
  }

  // Auth validation
  const loginRes = await requestJson(server, 'POST', '/api/auth/login', { body: { username: 'admin' } });
  assert.equal(loginRes.status, 400);

  const regRes = await requestJson(server, 'POST', '/api/auth/register', { body: { username: 'a', password: '123' } });
  assert.equal(regRes.status, 400);

  // 404 handler
  const notFoundRes = await requestJson(server, 'GET', '/api/does-not-exist');
  assert.equal(notFoundRes.status, 404);
  assert.deepEqual(notFoundRes.body, { error: 'Not found' });

  // Path traversal rejection on authenticated project creation
  const token = jwt.sign({ id: 'u1', username: 'admin', role: 'admin' }, getJwtSecret());
  const traversalRes = await requestJson(server, 'POST', '/api/projects', {
    headers: { Authorization: `Bearer ${token}` },
    body: { name: 'Test', rootPath: '../../etc/passwd' }
  });
  assert.equal(traversalRes.status, 400);
  assert.deepEqual(traversalRes.body, { error: 'Invalid rootPath' });
});

test('escapeRegex escapes regex metacharacters safely', () => {
  const escaped = findingsRouter.escapeRegex('src/[test]+(a)?.c$');
  assert.equal(escaped, 'src/\\[test\\]\\+\\(a\\)\\?\\.c\\$');
  assert.doesNotThrow(() => new RegExp(escaped, 'i'));
});

test('getMandateMappings returns domain mandates and falls back to general', () => {
  assert.deepEqual(reportsRouter.getMandateMappings('defense'), ['CISA BOD 22-01', 'NSA Memory Safety', 'DoD DevSecOps']);
  assert.deepEqual(reportsRouter.getMandateMappings('automotive'), ['ISO 26262 ASIL', 'UNECE R155', 'AUTOSAR']);
  assert.deepEqual(reportsRouter.getMandateMappings('unknown'), ['CWE Top 25', 'OWASP', 'NIST SSDF']);
});
