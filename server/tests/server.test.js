const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const { getJwtSecret } = require('../config/jwt');
const { authRequired, authOptional } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const errorHandler = require('../middleware/errorHandler');
const Finding = require('../models/Finding');
const findingsRouter = require('../routes/findings');
const reportsRouter = require('../routes/reports');
const { solveCweConstraint, verifyCandidatePatch } = require('../services/z3Verifier');
const { transpileCToRust } = require('../services/transpiler');
const { estimateProjectWCET } = require('../services/wcetEstimator');
const { sanitizeCSourceForCompiler, sanitizeRustSourceForCompiler } = require('../services/sandbox');
const { analyzeProject } = require('../services/analyzer');
const { runInWorker } = require('../services/workerPool');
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

test('authRequired enforces access token type and rejects refresh/missing/invalid tokens', () => {
  const makeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => { res.body = data; return res; };
    return res;
  };

  const res1 = makeRes();
  let nextCalled = false;
  authRequired({ headers: {} }, res1, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res1.statusCode, 401);

  const wrongTypeToken = jwt.sign({ id: 'u1', username: 'admin', role: 'admin', type: 'refresh' }, getJwtSecret());
  const res2 = makeRes();
  authRequired({ headers: { authorization: `Bearer ${wrongTypeToken}` } }, res2, () => { nextCalled = true; });
  assert.equal(nextCalled, false);
  assert.equal(res2.statusCode, 401);

  const validToken = jwt.sign({ id: 'u1', username: 'admin', role: 'admin', type: 'access' }, getJwtSecret());
  const req3 = { headers: { authorization: `Bearer ${validToken}` } };
  const res3 = makeRes();
  authRequired(req3, res3, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req3.user.username, 'admin');
});

test('requireRole enforces RBAC permissions', () => {
  const makeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => { res.body = data; return res; };
    return res;
  };

  const guard = requireRole('admin');
  const resDenied = makeRes();
  let called = false;
  guard({ user: { role: 'viewer' } }, resDenied, () => { called = true; });
  assert.equal(called, false);
  assert.equal(resDenied.statusCode, 403);

  const resAllowed = makeRes();
  guard({ user: { role: 'admin' } }, resAllowed, () => { called = true; });
  assert.equal(called, true);
});

test('authOptional attaches user when valid access token and continues when missing', () => {
  const req1 = { headers: {} };
  let called = false;
  authOptional(req1, {}, () => { called = true; });
  assert.equal(called, true);
  assert.equal(req1.user, undefined);

  const token = jwt.sign({ id: 'u2', username: 'analyst', role: 'analyst', type: 'access' }, getJwtSecret());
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
  } finally {
    process.env.NODE_ENV = prevEnv;
    console.error = origConsoleError;
  }
});

test('Finding model defines ordered SEVERITY_RANK', () => {
  assert.deepEqual(Finding.SEVERITY_RANK, {
    critical: 0, high: 1, medium: 2, low: 3, info: 4
  });
});

test('Z3 SMT solver synthesizes AST bounds and proves sat then unsat', async () => {
  const vuln = await solveCweConstraint({
    cwe: 'CWE-119',
    codeSnippet: 'memcpy(sensor_buf, src, packet_len);',
    astContext: { destVar: 'sensor_buf', destCapacity: 32, lenExpr: 'packet_len' }
  });
  assert.equal(vuln.status, 'sat');
  assert.match(vuln.witness, /sensor_buf_cap 32/);
  assert.match(vuln.witness, /packet_len/);

  const patched = await verifyCandidatePatch(
    { cwe: 'CWE-119', astContext: { destVar: 'sensor_buf', destCapacity: 32, lenExpr: 'packet_len' } },
    'if (packet_len > 32) return -1;\nmemcpy(sensor_buf, src, packet_len);'
  );
  assert.equal(patched.passed, true);
  assert.equal(patched.status, 'unsat');
});

test('Compiler sandbox blocks /etc/passwd includes, C23 #embed, Rust include_str!, and Rust #[path] attributes', async () => {
  const cSan = sanitizeCSourceForCompiler('#include "/etc/passwd"\nvoid f() {}');
  assert.equal(cSan.ok, true);
  assert.equal(cSan.blockedDirectives.length, 1);
  assert.doesNotMatch(cSan.sanitized, /\/etc\/passwd/);

  const embedSan = sanitizeCSourceForCompiler('const char secret[] = {\n#embed "/etc/passwd"\n};\nint ok = __has_embed("/etc/shadow");');
  assert.equal(embedSan.ok, true);
  assert.equal(embedSan.blockedDirectives.length, 2);
  assert.doesNotMatch(embedSan.sanitized, /#embed/);
  assert.doesNotMatch(embedSan.sanitized, /__has_embed/);

  const rSan = sanitizeRustSourceForCompiler('const SECRET: &str = include_str!("/etc/passwd");');
  assert.equal(rSan.ok, false);
  assert.match(rSan.error, /include_str!/);

  const rPathSan = sanitizeRustSourceForCompiler('#[path = "/etc/passwd"]\nmod leaked;');
  assert.equal(rPathSan.ok, false);
  assert.match(rPathSan.error, /#\[path\s*=/);

  const analysis = await analyzeProject({
    _id: '507f1f77bcf86cd799439011',
    language: 'c',
    files: [{
      path: 'src/evil.c',
      content: '#include "/etc/passwd"\n#embed "/etc/shadow"\nvoid f(char *d, const char *s, int n) {\n  char local_buf[32];\n  memcpy(local_buf, s, n);\n}\n'
    }]
  });
  assert.ok(analysis.findings.some((f) => f.cwe === 'CWE-22'));
  const memFinding = analysis.findings.find((f) => f.cwe === 'CWE-119');
  assert.ok(memFinding);
  assert.match(memFinding.z3Witness, /local_buf_cap 32/);
});

test('transpileCToRust handles unseen loops, local arrays, unsupported constructs, and emits FFI shim', () => {
  const code = [
    'int custom_pipeline(char *dest, const char *src, int n) {',
    '  char scratch[16];',
    '  for (int i = 0; i < n; i++) {',
    '    memcpy(dest, src, n);',
    '  }',
    '  goto cleanup;',
    '  free(dest);',
    '}'
  ].join('\n');

  const out = transpileCToRust(code, 'src/unseen.c');
  assert.match(out.rustCode, /#!\[forbid\(unsafe_code\)\]/);
  assert.match(out.rustCode, /let mut scratch = \[0u8; 16\]/);
  assert.match(out.rustCode, /for i in 0\.\.n/);
  assert.match(out.rustCode, /copy_from_slice/);
  assert.ok(out.unsupportedConstructs.some((u) => /goto cleanup/.test(u)));
  assert.match(out.ffiShim, /extern "C" fn custom_pipeline_ffi/);
});

test('workerPool executes Z3 SMT checks off the main event loop', async () => {
  const res = await runInWorker('solveCweConstraint', {
    cwe: 'CWE-190',
    codeSnippet: 'size_t bytes = samples * sizeof(double);',
    astContext: { elemVar: 'samples', elemSizeBytes: 8 }
  });
  assert.equal(res.status, 'sat');
  assert.match(res.witness, /samples/);
});

test('estimateProjectWCET extracts real functions and scales with architecture', () => {
  const proj = {
    files: [{
      path: 'src/ctrl.c',
      name: 'ctrl.c',
      content: 'void fast_fn(int x) {\n  return;\n}\nvoid loop_fn(int n) {\n  for (int i = 0; i < n; i++) { memcpy(a, b, 4); }\n}\n'
    }]
  };
  const x86 = estimateProjectWCET(proj, 'x86_64');
  const armv7 = estimateProjectWCET(proj, 'armv7');
  assert.equal(x86.functions.length, 2);
  assert.ok(armv7.functions[1].wcetCycles > x86.functions[1].wcetCycles);
});

test('HTTP routes enforce security headers, auth, validation, and 503 when DB disconnected', async (t) => {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const rootRes = await requestJson(server, 'GET', '/');
  assert.equal(rootRes.status, 200);
  assert.equal(rootRes.headers['x-content-type-options'], 'nosniff');

  const docsRes = await requestJson(server, 'GET', '/api/docs/openapi.json');
  assert.equal(docsRes.status, 200);
  assert.match(docsRes.body.openapi, /^3\./);

  const healthRes = await requestJson(server, 'GET', '/api/health');
  assert.equal(healthRes.status, 503);
  assert.equal(healthRes.body.status, 'degraded');

  for (const endpoint of ['/api/projects', '/api/findings', '/api/dashboard', '/api/settings', '/api/scans', '/api/audit']) {
    const res = await requestJson(server, 'GET', endpoint);
    assert.equal(res.status, 401);
  }

  const token = jwt.sign({ id: 'u1', username: 'admin', role: 'admin', type: 'access' }, getJwtSecret());
  const traversalRes = await requestJson(server, 'POST', '/api/projects', {
    headers: { Authorization: `Bearer ${token}` },
    body: { name: 'Test', rootPath: '../../etc/passwd' }
  });
  assert.equal(traversalRes.status, 400);
  assert.equal(traversalRes.body.error, 'Invalid rootPath');

  const badIdRes = await requestJson(server, 'GET', '/api/projects/not-an-object-id', {
    headers: { Authorization: `Bearer ${token}` }
  });
  assert.equal(badIdRes.status, 400);
});

test('escapeRegex and getMandateMappings helpers', () => {
  const escaped = findingsRouter.escapeRegex('src/[test]+(a)?.c$');
  assert.equal(escaped, 'src/\\[test\\]\\+\\(a\\)\\?\\.c\\$');
  assert.deepEqual(reportsRouter.getMandateMappings('defense'), ['CISA BOD 22-01', 'NSA Memory Safety', 'DoD DevSecOps']);
  assert.deepEqual(reportsRouter.getMandateMappings('unknown'), ['CWE Top 25', 'OWASP', 'NIST SSDF']);
});
