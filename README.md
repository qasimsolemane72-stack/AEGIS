# AEGIS — Air-Gapped Formal Verification & C-to-Rust Modernization Platform

**An offline-first MERN platform for sandboxed Clang AST analysis, AST-synthesized Z3 SMT verification, C-to-Rust modernization with an interactive Before/After sliding repair window, and compliance reporting.**

> **Why It Matters:** Memory-safety bugs in legacy C/C++ codebases drive roughly 70% of severe security vulnerabilities, yet defense, automotive, and medical-device teams cannot transmit proprietary firmware to cloud AI tools. AEGIS proves buffer, integer, and lifetime exploits mathematically on-premises (`sat` → `unsat`) and modernizes vulnerable C into `#![forbid(unsafe_code)]` Rust with zero outbound network calls.

[![CI](https://github.com/qasimsolemane72-stack/AEGIS/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/qasimsolemane72-stack/AEGIS/actions/workflows/ci.yml)
[![Zero-Login Interactive Preview](https://img.shields.io/badge/Interactive%20Demo-Zero%20Login%20Preview-059669?logo=githubpages&logoColor=white)](https://qasimsolemane72-stack.github.io/AEGIS/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](https://react.dev/)

> **Zero-Login Preview:** [Launch Interactive Static Demo](https://qasimsolemane72-stack.github.io/AEGIS/) *(pre-loaded with Z3 `sat` → `unsat` proofs, Before/After sliding correction window, and offline Monaco Diff — no login wall)*. Locally, click **Explore Interactive Demo (No Login)** on `/login`.

---

## Core Flow in 10 Lines (Vulnerable C → Z3 Witness → Verified Safe Rust)

```c
// 1. Vulnerable C (uploaded to AEGIS)
void copy_sensor(const char *src, int len) { char dst[32]; memcpy(dst, src, len); }
```
```smt2
; 2. AST-Synthesized Z3 SMT-LIB2 Counterexample (z3-solver WASM, 21.25 ms median)
(declare-const len Int) (declare-const dst_cap Int)
(assert (= dst_cap 32)) (assert (> len dst_cap))
(check-sat) ; -> sat  |  model: (len 33) (dst_cap 32)
```
```rust
// 3. Verified Safe Rust Output (#![forbid(unsafe_code)] core + separate audited FFI shim)
pub fn copy_sensor(dst: &mut [u8], src: &[u8], len: usize) -> Result<(), &'static str> {
    if len > dst.len() || len > src.len() { return Err("CWE-119 prevented"); }
    dst[..len].copy_from_slice(&src[..len]); Ok(())
}
```

---

## Visual Walkthrough

![AEGIS Before/After Sliding Window and Z3 Proof Demo](docs/demo.gif)

---

## Architecture & Key Engineering Decisions

![AEGIS Air-Gapped Architecture](docs/architecture.png)

- **Clang AST JSON (`-nostdinc`) over Pure Regex:** Extracts real variable names, declared array bounds (`VarDecl`), and `sizeof` widths from Clang's AST JSON to synthesize parameterized Z3 SMT-LIB2 constraints rather than hardcoded templates ([docs/DESIGN.md](docs/DESIGN.md)).
- **Bounded `worker_threads` Pool over Main-Loop Execution:** Isolates CPU-bound Z3 WASM solving, Clang parsing, and `rustc` checks inside [workerPool.js](server/services/workerPool.js) (`min(4, cpuCount)` workers) so `/api/health` and SSE streams stay responsive under concurrent scans.
- **Strict Rust Crate Boundary (`#![forbid(unsafe_code)]` Core vs. Thin FFI Shim):** `#![forbid(unsafe_code)]` governs the transpiled safe Rust core module, while raw C-pointer dereferencing (`extern "C"`) lives in a separate audited wrapper layer (`ffiShim`) so crate-root safety lints stay intact ([docs/DESIGN.md](docs/DESIGN.md)).

### Module Overview
- **React Client (`client/`)**: Interactive **Before/After Sliding Correction Window** (curtain reveal + offline Monaco `DiffEditor` + clickable Rust repair checklist), Recharts analytics, SSE live scan progress, self-hosted `@fontsource` fonts, and zero-login static demo support.
- **Express API (`server/`)**: Hardened REST + SSE API with `helmet`, Zod `strip()` validation, ObjectId guards, least-privilege RBAC (`viewer` default on `/register`), immutable `AuditLog`, and offline OpenAPI docs at [`GET /api/docs`](openapi.yaml).
- **Optional Local LLM Hook (`server/services/llmAdapter.js`)**: Disabled by default (`DISABLED (FORMAL ENGINE)`) unless `AEGIS_OLLAMA_MODEL` is explicitly configured; core verification requires zero LLM weights.

Documentation: [SRS](docs/SRS.md) · [System Design & Threat Model](docs/DESIGN.md) · [OpenAPI Spec](openapi.yaml)

---

## Measured Benchmarks & Concurrency Proof

Reproducible via `npm run benchmark` ([runBenchmark.js](server/benchmarks/runBenchmark.js)) and `npm run loadtest` ([loadTest.js](server/benchmarks/loadTest.js)):

| Benchmark / Metric | Measured Result | Scope / Method |
|--------------------|-----------------|----------------|
| **NIST Juliet-Style CWE Accuracy** | **92.9%** SAT detection (`13/14` vulnerable) · **7.1%** clean FP (`1/14`) | 28 curated C cases across 7 CWE classes (`CWE-119/120/190/416/476/787/22`) |
| **Safe-Rust & Differential Pass** | **100.0%** (`14/14` transpiled & differential vectors passed) | `transpiler.js` + `differentialTester.js` (`56.31 ms` median / `107.82 ms` p95 per case) |
| **Z3 SMT Solve Latency** | **21.25 ms** median / **26.26 ms** p95 | 20 warm AST-synthesized `CWE-119` runs in `z3-solver` WASM |
| **20-Scan Concurrency (`/api/health`)** | **1.81 ms** p50 · **58.99 ms** p95 · **0%** health errors | 20 concurrent `POST /api/scans` dispatched while polling `/api/health` (`96` samples) |
| **Automated Test Suite** | **26 passing** (`19` server/Z3/sandbox/HIL/DB E2E + `7` React UI) | `node --test` + `mongodb-memory-server` + React Testing Library |

---

## Security Model & Threat Boundaries

- **Least-Privilege Auth**: `POST /api/auth/register` defaults to read-only `viewer` and can be disabled via `ALLOW_SELF_REGISTER=false`. `seed.js` refuses weak default passwords (`admin123`) when `NODE_ENV=production`.
- **Compiler Subprocess Sandboxing (`server/services/sandbox.js`)**:
  - Blocks/strips `#include`, `#include_next`, `#import`, C23 `#embed`, `__has_include`, and `__has_embed` (`CWE-22`) and executes `clang` with `-nostdinc -nostdlibinc -fno-caret-diagnostics -fbracket-depth=64 -ferror-limit=10`, stripped env, `4s` timeout, and 256 KB / 5,000-line limits.
  - Rejects Rust `include!`, `include_str!`, `include_bytes!`, `env!`, `option_env!`, `#[path = "..."]`, and `#![feature(...)]` before running `rustc`.
  - Production multi-tenant deployments require OS-level worker isolation (`seccomp`, read-only rootfs, cgroup memory caps); see [docs/DESIGN.md](docs/DESIGN.md).

---

## Explicit Limitations

1. **Static Heuristic Cycle Estimator ≠ Hardware WCET**: Source-level loop/branch/call counts approximate relative cycle pressure across architectures and **do not** model compiled machine code, instruction caches, branch predictors, or bus contention.
2. **Memory Safety ≠ Full Behavioral Equivalence**: `rustc --crate-type lib` + `#![forbid(unsafe_code)]` + Z3 `unsat` prove syntax validity and targeted memory-safety invariants; behavioral equivalence requires differential testing (`POST /api/transpilation/:id/differential-test`) and target test suites.
3. **Supported C Subset**: Covers procedural C/C++ functions, loops, conditionals, local arrays, and standard memory/string patterns; constructs such as `goto`, `setjmp`, and inline `asm` are flagged explicitly in `unsupportedConstructs[]`.
4. **Single-Node SSE**: Current SSE streaming uses an in-process `EventEmitter`; horizontal multi-replica scaling requires Redis + BullMQ workers and Redis Pub/Sub (documented in [docs/DESIGN.md](docs/DESIGN.md)).

---

## Quick Start

### Option A: One-Command Docker Compose (Includes `clang`, `rustc`, `z3`, and MongoDB)

```bash
docker compose up --build
```

Open [http://localhost:5000](http://localhost:5000) (API docs at `http://localhost:5000/api/docs`).

## Hardware-in-the-Loop (Optional)

**Zero physical hardware is required for software mode, CI, or recruiter evaluations.** By default `AEGIS_HIL_ENABLED=false` and `docker-compose.yml` never binds host USB ports, falling back cleanly to `software_simulated` with `hardwareAttestation: null`.

When an **ESP32-C3 SuperMini** (`riscv32imc-unknown-none-elf`, `esp-hal` in [hardware/hil-runner/](hardware/hil-runner/)) and optional **Microchip ATECC608B** I2C Secure Element are attached:

```bash
docker compose -f docker-compose.yml -f docker-compose.hil.yml up --build
```

- **Strict Pre-Flash Gate**: [hilWorker.js](server/workers/hilWorker.js) / [hardwareBridge.js](server/services/hardwareBridge.js) reject flashing unless Z3 returned `unsat`, the Rust core enforces `#![forbid(unsafe_code)]`, and all `sandbox.js` denylists pass.
- **Watchdog & Concurrency**: Protected by a single-board mutex (`concurrency = 1`) and a 2-second Hardware Watchdog Timer (`HIL_WATCHDOG_TIMEOUT` over SSE).
- **Pre-Certification Disclaimer**: Compliance exports emit `complianceStatus: "PRE_CERTIFICATION_ARTIFACT"` (*"Not a formally qualified certification tool"*) and separate static heuristic cycle counts from `OBSERVED_HIGH_WATER_MARK` silicon timings.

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

## Testing, Benchmarks & Verification

```bash
npm run test:all     # 14 backend/Z3/sandbox/DB E2E + 7 React UI tests
npm run benchmark    # 28-case NIST Juliet-inspired CWE benchmark
npm run loadtest     # 20 concurrent scans + /api/health p95 latency proof
npm run build        # Production air-gapped client bundle
docker compose config
```

Automated checks run on every push/PR to `main` via [ci.yml](.github/workflows/ci.yml), zero-login static previews deploy via [pages.yml](.github/workflows/pages.yml), and tagged `v*` releases publish via [release.yml](.github/workflows/release.yml).

## License

Licensed under the [MIT License](LICENSE).
