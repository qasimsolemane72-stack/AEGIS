# AEGIS — System Design (HLD & LLD)

## 1. High-Level Design (HLD)

```text
+-----------------------------------------------------------------------+
| React 18 Client (Air-Gapped Bundle)                                   |
|  - Self-Hosted Fonts (@fontsource) & Local Monaco Editor + Worker     |
|  - Recharts Analytics + BeforeAfterSlider (Curtain + Monaco Diff)     |
|  - SSE EventSource for Live Scan Progress                             |
+-----------------------------------+-----------------------------------+
                                    | /api/* (HTTP + SSE, JWT access)
+-----------------------------------v-----------------------------------+
| Express 4 API Server (server/)                                        |
|  - Helmet, Rate Limit, CORS, Zod Validation, RBAC, AuditLogger        |
|  - Routes: auth, projects, scans, findings, transpilation,            |
|            wcet, dashboard, reports, settings, audit                  |
|  - Non-blocking Main Event Loop -> Node.js worker_threads Pool        |
+-----------------------------------+-----------------------------------+
                                    | worker_threads (Bounded Pool)
+-----------------------------------v-----------------------------------+
| Isolated Analysis & Verification Workers (workers/analysisWorker.js)  |
|  - sandbox.js: -nostdinc/-nostdlibinc, include/macro stripping, caps  |
|  - analyzer.js + z3Verifier.js: Clang AST JSON -> AST-Synthesized Z3  |
|  - transpiler.js + differentialTester.js: C->Rust + FFI + rustc check |
|  - wcetEstimator.js: Static Heuristic Cycle Model                     |
+-----------------------------------+-----------------------------------+
                                    | Mongoose 8
+-----------------------------------v-----------------------------------+
| Local MongoDB (127.0.0.1 / Docker service)                            |
|  Users, Projects(+files.content), Scans, Findings(+astContext),       |
|  Transpilations(+repairs[], ffiShim, differentialResult),              |
|  WCETs, Settings, AuditLogs                                           |
+-----------------------------------------------------------------------+
```

---

## 2. Security Model & Threat Boundaries

1. **Authentication & Least-Privilege RBAC**:
   - `POST /api/auth/register` provisions `viewer` (read-only) by default and can be disabled entirely via `ALLOW_SELF_REGISTER=false`.
   - JWT tokens carry `{ type: 'access' }` verified in `authRequired`.
   - `requireRole('admin' | 'analyst' | 'viewer')` enforces mutations on every route; `DELETE /api/projects/:id` and `PUT /api/settings` are `admin`-only.
   - `seed.js` refuses to run with weak default passwords (`admin123`) when `NODE_ENV=production`.
2. **Compiler Subprocess Sandboxing (`services/sandbox.js`)**:
   - **C/C++ (`clang`)**: Strips `#include`, `#include_next`, `#import`, C23 `#embed`, `__has_include`, and `__has_embed` directives before execution, flags traversal/embed directives as `CWE-22`, enforces 256 KB / 5,000-line limits, and invokes `clang` with `-nostdinc -nostdlibinc -fno-caret-diagnostics -fbracket-depth=64 -ferror-limit=10`, stripped environment (`PATH`, `LANG` only), 4s timeout, and 2 MB output cap.
   - **Rust (`rustc`)**: Rejects `include!`, `include_str!`, `include_bytes!`, `env!`, `option_env!`, `#[path = "..."]` module path attributes, and `#![feature(...)]`, executing in an isolated temp directory cleaned in `finally` with stripped environment and 6s timeout.
   - **Production Multi-Tenant Isolation Requirement**: Compiler frontends (`clang`, `rustc`) are complex C++/Rust parsers not hardened against adversarial inputs; production multi-tenant deployments MUST wrap compiler worker containers with OS-level isolation (`seccomp` profiles, `--read-only` rootfs, unprivileged UIDs, and cgroup memory/CPU caps).
3. **API Hardening**:
   - Zod `strip()` schemas eliminate mass assignment; `validateObjectId` rejects malformed IDs with `400`; centralized `errorHandler.js` suppresses stack/internal errors in production; `GET /api/health` returns `503` when MongoDB is disconnected.

---

## 3. Concurrency & Horizontal Scaling Architecture

- **Single-Node Isolation (`services/workerPool.js`)**: CPU-bound Z3 WASM SMT solving and compiler child processes run inside a bounded `worker_threads` pool (`min(4, cpuCount)` workers, `.unref()` when idle), keeping `/api/health` and Express SSE handlers non-blocking under concurrent load.
- **Multi-Instance Scaling Path**: For horizontal deployments across multiple API replicas, replace the in-process `workerPool` and `EventEmitter` in `jobRunner.js` with a **Redis + BullMQ** worker queue and **Redis Pub/Sub** channel fanning out scan progress events to whichever replica holds a client's SSE connection.

---

## 4. Semantic Equivalence, C-ABI FFI & Static Cycle Model Boundaries

- **Memory Safety vs. Behavioral Equivalence**: Passing `rustc --edition 2021 --crate-type lib` with `#![forbid(unsafe_code)]` and Z3 `unsat` proves syntax validity and elimination of the targeted memory-safety violation—not full semantic equivalence. `POST /api/transpilation/:id/differential-test` runs boundary test vectors (and a `rustc --test` harness when `rustc` is installed) to validate runtime behavior.
- **C-ABI FFI Crate Boundary**: `#![forbid(unsafe_code)]` governs the transpiled safe Rust core module (`safe_core`), while thin audited `unsafe extern "C"` FFI shims (`ffiShim`) live in a separate wrapper layer (`ffi.rs`) so raw pointer dereferencing (`core::slice::from_raw_parts`) never conflicts with crate-root `#![forbid(unsafe_code)]` lints.
- **Static Heuristic Cycle Estimator & Optional HIL Timing**: `wcetEstimator.js` estimates relative cycle pressure from source-level control flow (`STATIC_HEURISTIC`). The optional ESP32-C3 + ATECC608B plugin (`hardwareBridge.js`, `workers/hilWorker.js`, `hardware/hil-runner/`) runs behind a single-board mutex (`concurrency = 1`) and a 2s WDT, recording `hilObservedMaxUs` and `hilObservedJitterUs` (`timingMethod: "OBSERVED_HIGH_WATER_MARK"`) separately from `staticHeuristicCycles`, while falling back cleanly to `software_simulated` (`hardwareAttestation: null`) when no USB board is present. Reports strictly carry `complianceStatus: "PRE_CERTIFICATION_ARTIFACT"`.
