# AEGIS — Software Requirements Specification (SRS)

## 1. Planning & Feasibility (Stage 1)

### 1.1 Problem Statement
Safety-critical and defense/automotive/medtech engineering teams operating in air-gapped environments need an on-premises platform to analyze C/C++ codebases for memory and arithmetic vulnerabilities, formally verify counterexamples and candidate patches, track safe C-to-Rust migrations with clear repair explanations, inspect worst-case execution time (WCET) margins, and export compliance reports without outbound network calls.

### 1.2 Feasibility & Local Toolchain
- **Frontend**: React 18 SPA with locally bundled fonts (`@fontsource/inter`, `@fontsource/jetbrains-mono`), offline Monaco Editor (`monaco-editor`), Recharts visualizations, and an interactive Before/After sliding code correction window.
- **Backend**: Node.js 20+ / Express 4 REST + Server-Sent Events (SSE) API backed by local MongoDB.
- **Analysis Engines**:
  - **AST & Static Analyzer**: Local Clang JSON AST (`clang -Xclang -ast-dump=json -fsyntax-only`) combined with deterministic C/C++ AST & pattern rules when `clang` is unavailable.
  - **Formal Verification**: Real `z3-solver` (WASM SMT solver) solving buffer bounds, integer overflow, null-dereference, and use-after-free constraints and re-verifying candidate patches.
  - **C-to-Rust Transpiler & Repair Tracker**: Deterministic AST-aware C-to-Rust transformation (with optional local `ollama` model enhancement when running locally) + `rustc` borrow-checker execution (when `rustc` is installed, e.g., inside Docker) + structured `repairs[]` line-mapped records.
  - **WCET Estimator**: Function-level control-flow/loop/call cost estimation across target CPU architectures (`x86_64`, `armv8`, `armv7`, `riscv64`, `powerpc`).

### 1.3 Scope
- **In Scope**: Real local/uploaded C/C++ file analysis, real Z3 SAT/UNSAT verification, structured C-to-Rust repair annotations + sliding before/after UI + Monaco Diff toggle, real WCET estimation from parsed functions, RBAC (`admin`, `analyst`, `viewer`), Zod request validation, audit logging, live Recharts metrics, SSE scan progress, integration/UI tests, Docker Compose packaging.
- **Out of Scope**: Cloud SaaS telemetry, remote git cloning over the internet, full arbitrary LLVM binary decompilation.

---

## 2. Functional Requirements (FRs) — Stage 2

- **FR-1 (Authentication & RBAC)**: Support JWT Bearer auth (`type: "access"`) with roles `admin`, `analyst`, and `viewer`. `viewer` is read-only; `analyst` can import projects, run scans, triage findings, transpile, and run WCET; `admin` can additionally delete projects and modify global settings.
- **FR-2 (Real Project & Source Ingestion)**: Users can import projects with actual `.c`, `.cpp`, and `.h` source file contents (via browser file/folder picker or API payload) stored safely without path traversal (`..`).
- **FR-3 (Real AST + Z3 Scan Pipeline)**: Triggering a scan runs asynchronous stages (`AST -> GNN/Heuristic -> SAE -> Z3`) over the project's actual files, streams progress via SSE (`/api/scans/:id/stream`), supports cancellation, and persists real CWE findings with line ranges, snippets, and Z3 SMT-LIB witnesses.
- **FR-4 (Multi-Sample Repair & Z3 Re-verification)**: Generating candidate fixes produces 3 context-aware patches; verifying a candidate runs Z3 against the patched constraint to confirm `unsat` (safe) vs `sat` (counterexample remains), respecting `Settings.maxReverifyAttempts` and `Settings.z3Strictness`.
- **FR-5 (C-to-Rust Transpilation & Repair Tracking)**: Transpiling a C/C++ file or finding generates safe Rust code, runs `rustc` borrow-checking when available, and produces a structured `repairs[]` list (`cwe`, `category`, `title`, `beforeConstruct`, `afterConstruct`, `beforeLines`, `afterLines`, `explanation`, `verifiedBy`).
- **FR-6 (Sliding Before/After Correction Window)**: Both `Transpilation` and `FindingDetail` provide an interactive curtain slider (0–100% draggable before/after reveal with line highlights) plus a Monaco Diff toggle and clickable repair items that jump to and highlight the exact repaired lines.
- **FR-7 (WCET Analysis & Dynamic Dashboard)**: `POST /api/wcet` parses functions from the project's source files and estimates cycle counts/margins per target architecture. `GET /api/dashboard` computes `fpRate`, `wcetCompliance`, and historical scan trends from persisted database records.
- **FR-8 (Audit Trail & Compliance Export)**: Record security-relevant actions in `AuditLog` and generate domain-mapped (`defense`, `automotive`, `medtech`, `financial`, `general`) JSON and print-ready PDF compliance reports.

---

## 3. Non-Functional Requirements (NFRs)

- **NFR-1 (Air-Gap Integrity)**: Zero external CDN requests at runtime (no Google Fonts CDN, no remote Monaco CDN).
- **NFR-2 (Security)**: Zod validation on all inputs, `ObjectId` route guards, centralized error handler with no stack/internal leaks in production, strict `JWT_SECRET` enforcement in production.
- **NFR-3 (Health & Observability)**: `/api/health` returns HTTP `503` when MongoDB is disconnected (`readyState !== 1`).
- **NFR-4 (Verification & Reproducibility)**: Full automated backend DB integration tests (`mongodb-memory-server`), React component tests, multi-stage `Dockerfile`, `docker-compose.yml`, and green GitHub Actions CI.
