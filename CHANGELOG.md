# Changelog

All notable changes to this project are documented in this file.

## [2.1.0]

### Security, Concurrency & Framing
- Re-positioned AEGIS honestly around **Formal Verification & C-to-Rust Modernization** (with an optional local Ollama adapter in `server/services/llmAdapter.js`, disabled by default).
- Defaulted public `POST /api/auth/register` to least-privilege `viewer` role and added `ALLOW_SELF_REGISTER=false` gate plus production credential guard in `server/seed.js`.
- Added strict compiler subprocess sandboxing (`server/services/sandbox.js`): strips `#include` traversal directives, passes `-nostdinc -nostdlibinc -fno-caret-diagnostics -fbracket-depth=64 -ferror-limit=10` to `clang`, blocks Rust `include!`/`include_str!`/`env!`/`#![feature]` macros, strips sensitive env vars, and enforces size/line/timeout caps.
- Offloaded Z3 WASM SMT solving and compiler execution to a bounded Node.js `worker_threads` pool (`server/services/workerPool.js` + `server/workers/analysisWorker.js`).
- Upgraded `z3Verifier.js` + `analyzer.js` to synthesize SMT-LIB2 constraints directly from AST-extracted variable names, declared array capacities, `sizeof` element sizes, and enclosing bounds guards.
- Expanded `transpiler.js` for loops, local arrays, multi-type parameters, unsupported construct warnings, thin audited `extern "C"` FFI boundary generation, and added `POST /api/transpilation/:id/differential-test`.
- Rebranded `WCET Analyzer` to **Static Heuristic Cycle Estimator** with explicit hardware-WCET limitations in UI and documentation.

## [2.0.0]

### Verification Engines, Sliding Correction Window & Packaging
- Added `BeforeAfterSlider` (curtain reveal + offline Monaco `DiffEditor` + clickable Rust repair breakdown), Recharts dashboards, SSE scan streaming, self-hosted `@fontsource` fonts, local `monaco-editor`, `mongodb-memory-server` tests, React tests, and Docker Compose.
