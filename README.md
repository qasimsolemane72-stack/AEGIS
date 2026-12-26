# AEGIS — Air-Gapped Formal Verification & C-to-Rust Modernization Platform

**An offline-first, air-gapped MERN platform for sandboxed Clang AST static analysis, AST-synthesized Z3 SMT formal verification, C-to-Rust modernization with an interactive Before/After sliding repair window, static heuristic cycle estimation, and compliance reporting.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)

---

## Visual Walkthrough

![AEGIS Before/After Sliding Window and Z3 Proof Demo](docs/demo.gif)

---

## Architecture

![AEGIS Air-Gapped Architecture](docs/architecture.png)

AEGIS runs **100% offline** with zero external CDN or telemetry requests (self-hosted `@fontsource` fonts, bundled `monaco-editor` + local web worker, local `z3-solver` WASM, and local MongoDB):

- **React Client (`client/`)**: Interactive **Before/After Sliding Correction Window** (draggable curtain slider + offline Monaco `DiffEditor` + clickable Rust repair checklist), Recharts analytics, SSE live scan progress, local `.c/.cpp/.h` upload, and JSON + Print/PDF compliance reports.
- **Express API (`server/`)**: Hardened REST + SSE API (`helmet`, Zod payload stripping, ObjectId guards, least-privilege RBAC, JWT `access` token validation, immutable `AuditLog`, and DB-probing `/api/health`).
- **Isolated `worker_threads` Verification Pool (`server/workers/`, `server/services/`)**:
  - `analyzer.js` + `z3Verifier.js`: Runs sandboxed `clang -nostdinc -nostdlibinc -Xclang -ast-dump=json` (with deterministic AST fallback), extracts real variable names, declared array sizes, and enclosing guard expressions, and synthesizes **Z3 SMT-LIB2 proofs** (`sat` counterexample witnesses and `unsat` patch verification).
  - `transpiler.js` + `differentialTester.js`: Transforms C/C++ functions, loops, local arrays, and unsafe memory/allocation calls into `#![forbid(unsafe_code)]` Rust with line-mapped `repairs[]`, thin audited `extern "C"` FFI shims, `rustc --edition 2021 --crate-type lib` checks, and differential boundary testing.
  - `wcetEstimator.js`: **Static Heuristic Cycle Estimator** computing source-level cycle pressure across `x86_64`, `armv8`, `armv7`, `riscv64`, and `powerpc`.
  - `llmAdapter.js`: Optional local Ollama GGUF status hook (disabled by default unless `AEGIS_OLLAMA_MODEL` is configured; core verification requires zero LLM weights).

Documentation: [SRS](docs/SRS.md) · [System Design & Threat Model](docs/DESIGN.md)

---

## Measured Benchmarks (Local Apple Silicon / Node 20+)

| Metric | Measured Result | Scope / Method |
|--------|-----------------|----------------|
| **Supported CWE Classes** | 7 (`CWE-119`, `CWE-120`, `CWE-190`, `CWE-416`, `CWE-476`, `CWE-787`, `CWE-22`) | Buffer, string, arithmetic, UAF, null deref, OOB write, sandbox include block |
| **Z3 SMT Solve Latency** | **21.25 ms** median / **26.26 ms** p95 | 20 warm runs in `z3-solver` WASM (`CWE-119` AST-synthesized bounds proof) |
| **Sandboxed Clang AST Parse** | **53.66 ms** | `clang -nostdinc -nostdlibinc -Xclang -ast-dump=json` subprocess |
| **C-to-Rust Repair Pass** | **1.01 ms** | Deterministic AST transpiler + line-mapped `repairs[]` extraction |
| **Automated Tests** | **15 passing** (14 server/Z3/DB E2E + 1 React UI) | `node --test` + `mongodb-memory-server` + React Testing Library |

---

## Security Model & Threat Boundaries

- **Least-Privilege Auth**: `POST /api/auth/register` defaults to read-only `viewer` and can be disabled via `ALLOW_SELF_REGISTER=false`. `seed.js` refuses weak default passwords (`admin123`) when `NODE_ENV=production`.
- **Compiler Subprocess Sandboxing (`server/services/sandbox.js`)**:
  - Blocks/strips `#include` / `#include_next` / `__has_include` traversal directives (`CWE-22`) and executes `clang` with `-nostdinc -nostdlibinc -fno-caret-diagnostics -fbracket-depth=64 -ferror-limit=10`, stripped environment (`PATH`, `LANG`), `4s` timeout, and 256 KB / 5,000-line limits.
  - Rejects Rust `include!`, `include_str!`, `include_bytes!`, `env!`, `option_env!`, and `#![feature(...)]` before running `rustc` (`6s` timeout, stripped env, temp dir cleanup).
- **Non-Blocking Event Loop**: CPU-intensive Z3 WASM and compiler tasks run in a bounded `worker_threads` pool (`server/services/workerPool.js`) so `/api/health` and SSE streams stay responsive.

---

## Explicit Limitations

1. **Static Heuristic Cycle Estimator ≠ Hardware WCET**: Source-level loop/branch/call counts approximate relative pressure across architectures and **do not** model compiled machine code, instruction caches, branch predictors, or bus contention.
2. **Memory Safety ≠ Full Behavioral Equivalence**: `rustc --crate-type lib` + `#![forbid(unsafe_code)]` + Z3 `unsat` prove syntax validity and targeted memory-safety invariants; full behavioral equivalence requires differential testing (`POST /api/transpilation/:id/differential-test`) and target test suites.
3. **Supported C Subset**: Focuses on procedural C/C++ functions, loops, conditionals, local arrays, and standard memory/string patterns; constructs such as `goto`, `setjmp`, and inline `asm` are flagged explicitly in `unsupportedConstructs[]`.
4. **Single-Node SSE**: Current SSE streaming uses an in-process `EventEmitter`; horizontal multi-replica scaling requires Redis + BullMQ workers and Redis Pub/Sub (documented in [docs/DESIGN.md](docs/DESIGN.md)).

---

## Quick Start

### Option A: One-Command Docker Compose (Includes `clang`, `rustc`, `z3`, and MongoDB)

```bash
docker compose up --build
```

Open [http://localhost:5000](http://localhost:5000).

### Option B: Local Development

```bash
npm run install:all
cp server/.env.example server/.env
npm run seed
npm run dev:server
# In a second terminal:
npm run start:client
```

Default local dev seeded accounts: `admin` / `admin123`, `analyst` / `analyst123`, `viewer` / `viewer123`.

---

## Testing & Verification

```bash
npm run test:all
npm run build
docker compose config
```

Automated checks run on every push/PR to `main` via [ci.yml](.github/workflows/ci.yml).

## License

Licensed under the [MIT License](LICENSE).
