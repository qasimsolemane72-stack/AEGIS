# Changelog

All notable changes to this project are documented in this file.

## [1.2.0]

### Security
- JWT authentication (`login`, `register`, `me`) with `bcryptjs` password hashing and protected `/api/*` routes.
- `helmet` security headers, restricted CORS policy, API & auth rate limiting, and `2mb` JSON body size limit.
- Centralized JWT secret validation enforcing non-placeholder secrets in production (`server/config/jwt.js`).
- Restricted public `/api/auth/register` to the `analyst` role and regex-escaped `/api/findings` search queries.
- Sanitized error responses in production (`NODE_ENV=production`).

### Features & Correctness
- Severity ranking (`severityRank`: `critical` -> `high` -> `medium` -> `low` -> `info`) across dashboard and paginated findings queries.
- Cascading deletes for projects across findings, scans, transpilations, and WCET records.
- Multi-sample candidate fix generation (`n=3`), per-candidate verification simulation, and max-attempt escalation tracking.
- C-to-Rust transpilation job tracking, WCET deadline margin analysis, and domain compliance report exports (JSON + Print/PDF).
- Automated server unit and HTTP integration tests (`node --test`) and GitHub Actions CI workflow.
