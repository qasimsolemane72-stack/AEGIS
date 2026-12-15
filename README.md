# AEGIS — Air-Gapped AI Code Verifier

**An offline-first, air-gapped MERN platform for static security triage, Z3 formal verification simulation, C-to-Rust transpilation tracking, WCET deadline analysis, and compliance reporting.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-Local-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)

---

## Architecture

![AEGIS Air-Gapped Architecture](docs/architecture.png)

AEGIS is designed for on-premises environments with zero external telemetry:

- **React Client (`client/`)**: Single-page application with Monaco Editor, Recharts visualizations, auth-aware Axios interceptors, and print-ready PDF/JSON compliance reports.
- **Express API (`server/`)**: Hardened REST API protected by `helmet`, restricted CORS, rate limiting, `2mb` request body caps, and JWT Bearer authentication (`bcryptjs` password hashing).
- **Local MongoDB (`127.0.0.1`)**: Indexed Mongoose schemas (`User`, `Project`, `Scan`, `Finding`, `Transpilation`, `WCET`, `Settings`) with cascading project deletes and numeric severity ranking.

---

## Key Features

### Security & Air-Gap Posture
- JWT authentication (`/api/auth/login`, `/api/auth/register`, `/api/auth/me`) protecting all operational routes.
- Production startup guard (`server/config/jwt.js`) requiring a strong, non-placeholder `JWT_SECRET` when `NODE_ENV=production`.
- Helmet HTTP headers, CORS origin filtering, auth/API rate limiting, and sanitized production error responses.
- Air-gap trust indicators in the UI sidebar and Settings page (`offlineMode`, `telemetryDisabled`).

### Verification, Repair & Reporting Workflows
- **Dashboard & Scan Pipeline**: Real-time scan polling across a 4-stage pipeline (`AST -> GNN -> SAE -> Z3`), severity breakdown, and risk score metrics.
- **Findings Triage & Repair Loop**: Server-side pagination, regex-safe search, severity ranking (`critical -> high -> medium -> low -> info`), Z3 counterexample witness display, multi-sample fix candidate generation (`n=3`), per-candidate re-verification simulation, and escalation after max attempts.
- **C-to-Rust Transpilation**: Track C/C++ to safe Rust conversion jobs with Monaco Editor previews and borrow-checker status.
- **WCET Analyzer**: Inspect worst-case execution time cycles, deadlines, and pass/fail margins per function across target architectures.
- **Compliance Reports**: Generate structured audit reports mapped to Defense (`CISA BOD 22-01`, `NSA Memory Safety`, `DoD DevSecOps`), Automotive (`ISO 26262 ASIL`, `UNECE R155`, `AUTOSAR`), MedTech (`IEC 62304`, `FDA Premarket Cybersecurity`, `ISO 14971`), Financial (`PCI DSS`, `SOC 2`, `FFIEC`), or General (`CWE Top 25`, `OWASP`, `NIST SSDF`) mandates, exportable via JSON or browser Print/PDF.

---

## Project Scope & Simulation Notice

The full-stack web platform—authentication, RBAC/session handling, MongoDB persistence, cascading deletes, server-side pagination, configuration management, and report exports—is implemented end to end.

The underlying analysis engines are **currently simulated** for local demonstration and workflow prototyping:
- The `AST -> GNN -> SAE -> Z3` scan pipeline generates representative CWE findings on a timer.
- Candidate fix generation/re-verification, C-to-Rust transpilation, and WCET cycle tables return deterministic/mocked outputs rather than invoking live ML weights, `rustc`, or a Z3/ESBMC binary.
- Project creation stores repository metadata rather than reading from a local filesystem picker or writing patches back to disk.

---

## Quick Start

### Prerequisites
- **Node.js** `20+` (see `.nvmrc`)
- **MongoDB** running locally on `mongodb://127.0.0.1:27017`

### 1. Install Dependencies

```bash
npm run install:all
```

### 2. Configure the Server

```bash
cp server/.env.example server/.env
```

Edit `server/.env` as needed (especially `JWT_SECRET` for non-local use):

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `5000` | Express HTTP port |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/air_gapped_verifier` | Local MongoDB connection string |
| `JWT_SECRET` | `change-this-to-a-long-random-string-in-production` | Secret key for signing JWT tokens (enforced in production) |
| `JWT_EXPIRES_IN` | `24h` | JWT expiration window |
| `CORS_ORIGIN` | `http://localhost:3000` | Allowed frontend origin |
| `NODE_ENV` | `development` | Runtime mode (`development`, `production`, `test`) |

### 3. Seed Demo Data & Start the Backend

```bash
npm run seed
npm run dev:server
```

Default seeded credentials (change immediately in any shared deployment):
- **Username**: `admin`
- **Password**: `admin123`

### 4. Start the Frontend

In a second terminal:

```bash
npm run start:client
```

Open [http://localhost:3000](http://localhost:3000) and sign in.

---

## Available Scripts

Run from the repository root:

| Command | Description |
|---------|-------------|
| `npm run install:all` | Install dependencies for both `server/` and `client/` |
| `npm run seed` | Seed MongoDB with the default admin user, sample projects, scan, findings, and settings |
| `npm run dev:server` | Start Express API with `nodemon` |
| `npm run start:server` | Start Express API with `node` |
| `npm run start:client` | Start React development server on port `3000` |
| `npm run build` | Build production static bundle in `client/build/` |
| `npm test` | Run backend unit and HTTP integration tests (`node --test`) |

---

## API Reference

All `/api/*` data endpoints require an `Authorization: Bearer <token>` header unless marked **Public**.

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| `GET` | `/api/health` | Public | Server & MongoDB connectivity status |
| `POST` | `/api/auth/login` | Public | Authenticate user and issue JWT |
| `POST` | `/api/auth/register` | Public | Register an `analyst` account and issue JWT |
| `GET` | `/api/auth/me` | Bearer | Return current authenticated user |
| `GET` | `/api/dashboard` | Bearer | Aggregated risk score, severity counts, recent scans, and open findings |
| `GET` / `POST` | `/api/projects` | Bearer | List or import project metadata |
| `GET` / `PUT` / `DELETE` | `/api/projects/:id` | Bearer | Fetch, update, or cascade-delete a project |
| `GET` / `POST` | `/api/scans` | Bearer | List scan jobs or start a pipeline scan |
| `GET` | `/api/scans/:id` | Bearer | Poll scan stage progress and summary |
| `GET` | `/api/findings` | Bearer | Paginated findings (`?page=&limit=&severity=&status=&search=&sort=`) |
| `GET` / `PATCH` | `/api/findings/:id` | Bearer | Retrieve or update finding status/remediation |
| `POST` | `/api/findings/:id/candidates` | Bearer | Generate multi-sample fix candidates (`n=3`) |
| `POST` | `/api/findings/:id/candidates/:idx/verify` | Bearer | Verify a candidate fix and track escalation attempts |
| `GET` / `POST` / `PATCH` | `/api/transpilation` | Bearer | Manage C-to-Rust transpilation jobs |
| `GET` / `POST` | `/api/wcet` | Bearer | Retrieve or run WCET deadline analyses |
| `POST` | `/api/reports/generate` | Bearer | Build a domain-mapped compliance report payload |
| `GET` / `PUT` | `/api/settings` | Bearer | Read or update global model/Z3/air-gap settings |

---

## Repository Structure

```text
.
├── .github/
│   ├── ISSUE_TEMPLATE/        # Bug report and feature request templates
│   ├── PULL_REQUEST_TEMPLATE.md
│   └── workflows/ci.yml       # Server tests + client build CI pipeline
├── client/                    # React 18 frontend (CRA)
│   ├── public/
│   └── src/
│       ├── layouts/           # App shell and navigation sidebar
│       ├── pages/             # Dashboard, Findings, Transpilation, WCET, Compliance, Settings
│       ├── services/api.js    # Axios client with JWT and 401 handling
│       └── styles/
├── docs/
│   └── architecture.png       # System architecture diagram
├── server/                    # Express + Mongoose backend
│   ├── config/jwt.js          # Environment-aware JWT secret validation
│   ├── middleware/            # Auth & centralized error handling
│   ├── models/                # Mongoose schemas and indexes
│   ├── routes/                # Modular REST route handlers
│   ├── tests/server.test.js   # Unit and HTTP integration tests
│   ├── .env.example
│   ├── seed.js                # Database seed script
│   └── server.js              # Express app configuration & entrypoint
├── CHANGELOG.md
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── LICENSE
├── SECURITY.md
└── package.json
```

---

## Testing & CI

Automated checks run via GitHub Actions on every push and pull request to `main` (`.github/workflows/ci.yml`):

```bash
# Run server unit and HTTP integration tests
npm test

# Verify production frontend bundle builds cleanly
npm run build
```

---

## Contributing & Security

- Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before submitting pull requests.
- To report a security issue, follow [SECURITY.md](SECURITY.md).

## License

Licensed under the [MIT License](LICENSE).
