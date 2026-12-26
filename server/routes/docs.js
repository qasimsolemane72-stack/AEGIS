const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const router = express.Router();
const SPEC_PATH = path.join(__dirname, '../../openapi.yaml');

function loadSpec() {
  const raw = fs.readFileSync(SPEC_PATH, 'utf8');
  return { raw, parsed: yaml.load(raw) };
}

router.get('/openapi.yaml', (req, res, next) => {
  try {
    const { raw } = loadSpec();
    res.type('text/yaml').send(raw);
  } catch (err) {
    next(err);
  }
});

router.get('/openapi.json', (req, res, next) => {
  try {
    const { parsed } = loadSpec();
    res.json(parsed);
  } catch (err) {
    next(err);
  }
});

router.get('/', (req, res, next) => {
  try {
    const { parsed } = loadSpec();
    const rows = Object.entries(parsed.paths || {}).flatMap(([routePath, methods]) =>
      Object.entries(methods).map(([method, op]) => `
        <tr>
          <td><span class="method m-${method}">${method.toUpperCase()}</span></td>
          <td class="mono">/api${routePath}</td>
          <td>${op.summary || ''}</td>
          <td>${op.security ? 'JWT Bearer' : 'Public'}</td>
        </tr>
      `)
    ).join('');

    res.type('text/html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${parsed.info.title} — Offline API Docs</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 980px; margin: 32px auto; padding: 0 20px; color: #0f172a; background: #f8fafc; }
    h1 { font-size: 24px; margin-bottom: 6px; }
    p { color: #475569; margin-bottom: 20px; }
    .links { margin-bottom: 20px; display: flex; gap: 12px; }
    .links a { background: #0f172a; color: #fff; padding: 6px 12px; border-radius: 6px; text-decoration: none; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
    th, td { padding: 10px 14px; text-align: left; border-bottom: 1px solid #e2e8f0; font-size: 13px; }
    th { background: #f1f5f9; font-weight: 600; }
    .mono { font-family: ui-monospace, monospace; }
    .method { padding: 2px 8px; border-radius: 4px; font-weight: 700; font-size: 11px; }
    .m-get { background: #dbeafe; color: #1d4ed8; }
    .m-post { background: #dcfce7; color: #15803d; }
    .m-put, .m-patch { background: #fef3c7; color: #b45309; }
    .m-delete { background: #fee2e2; color: #b91c1c; }
  </style>
</head>
<body>
  <h1>${parsed.info.title} (v${parsed.info.version})</h1>
  <p>${parsed.info.description} (100% self-hosted — zero external CDN calls)</p>
  <div class="links">
    <a href="/api/docs/openapi.json">OpenAPI JSON</a>
    <a href="/api/docs/openapi.yaml">OpenAPI YAML</a>
  </div>
  <table>
    <thead><tr><th>Method</th><th>Path</th><th>Summary</th><th>Auth</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
