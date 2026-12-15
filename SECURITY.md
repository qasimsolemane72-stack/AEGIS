# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in AEGIS, please report it responsibly **without** opening a public GitHub issue with exploit details.

- Use GitHub **Private Vulnerability Reporting** (Security tab -> *Report a vulnerability*) if enabled on the repository, or contact the repository maintainers directly.
- Include reproduction steps, affected files or endpoints, and potential impact.

We aim to acknowledge reports within 48 hours and provide a remediation plan or patch as soon as practical.

## Built-In Security Controls

- **Air-Gapped Design**: Local MongoDB persistence with zero outbound telemetry.
- **Authentication**: JWT Bearer authentication (`authRequired` middleware) with `bcryptjs` password hashing.
- **Production Secret Enforcement**: `NODE_ENV=production` rejects missing, placeholder, or weak `JWT_SECRET` values at startup.
- **HTTP Hardening**: `helmet` security headers, restricted CORS origin validation, `express-rate-limit` on `/api/` and `/api/auth/*`, and a `2mb` JSON payload limit.
- **Role Safety**: Public `/api/auth/register` defaults new users to the `analyst` role and ignores client-supplied privilege escalation fields.
- **Error Sanitization**: Stack traces and internal 500 error details are withheld when `NODE_ENV=production`.

## Deployment Checklist

Before deploying outside local development:

1. Replace the placeholder `JWT_SECRET` in `server/.env` with a cryptographically random secret (32+ characters).
2. Change the seeded `admin` password (`admin123`) immediately after initial login.
3. Set `NODE_ENV=production` and restrict `CORS_ORIGIN` to your exact frontend origin.
4. Bind MongoDB to localhost or an isolated private subnet with authentication enabled.
