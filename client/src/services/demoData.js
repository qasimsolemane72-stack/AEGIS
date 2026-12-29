const CONTROL_C = `#include <string.h>
#include <stdlib.h>

#define SENSOR_BUF_SIZE 64

void process_sensor_packet(char *sensor_buf, const char *incoming, int packet_len) {
    memcpy(sensor_buf, incoming, packet_len);
}

int allocate_telemetry_frame(int samples) {
    size_t bytes = samples * sizeof(double);
    char *frame = malloc(bytes);
    frame[0] = 1;
    free(frame);
    return frame[0];
}`;

const SAFE_RUST = `// Transpiled from src/control_loop.c by AEGIS Safe-Rust Modernization Engine
// Note: rustc proves syntax + memory safety; run differential tests for behavioral equivalence.
#![forbid(unsafe_code)]

pub const SENSOR_BUF_SIZE: usize = 64;

pub fn process_sensor_packet(sensor_buf: &mut [u8], incoming: &[u8], packet_len: usize) -> Result<(), &'static str> {
    if packet_len > sensor_buf.len() || packet_len > incoming.len() {
        return Err("CWE-119 prevented: copy length exceeds slice bounds");
    }
    sensor_buf[..packet_len].copy_from_slice(&incoming[..packet_len]);
    Ok(())
}

pub fn allocate_telemetry_frame(samples: usize) -> Result<i64, &'static str> {
    let alloc_bytes = samples.checked_mul(std::mem::size_of::<u64>()).ok_or("CWE-190: multiplication overflow")?;
    let mut frame: Vec<u8> = vec![0u8; alloc_bytes];
    *frame.get_mut(0).ok_or("CWE-787: index out of bounds")? = (1) as u8;
    drop(frame); // Move semantics prevent UAF at compile time
    Ok(0)
}`;

const FFI_SHIM = `// Thin audited C-ABI FFI boundary (kept in a separate ffi.rs crate outside #![forbid(unsafe_code)])
#[no_mangle]
pub unsafe extern "C" fn process_sensor_packet_ffi(dest: *mut u8, dest_len: usize, src: *const u8, src_len: usize) -> i32 {
    if dest.is_null() || src.is_null() {
        return -1;
    }
    // SAFETY: Caller guarantees valid non-null buffers up to dest_len/src_len.
    let d_slice = core::slice::from_raw_parts_mut(dest, dest_len);
    let s_slice = core::slice::from_raw_parts(src, src_len);
    match safe_core::process_sensor_packet(d_slice, s_slice, src_len) {
        Ok(_) => 0,
        Err(_) => -1,
    }
}`;

export const demoState = {
  projects: [
    {
      _id: 'demo-proj-1',
      name: 'Flight Control Firmware (Demo)',
      description: 'Pre-seeded avionics control loop for zero-login static review',
      rootPath: '/opt/projects/flight-control',
      language: 'c',
      status: 'scanned',
      riskScore: 68,
      files: [
        { path: 'src/control_loop.c', name: 'control_loop.c', language: 'c', content: CONTROL_C, riskScore: 82, size: CONTROL_C.length }
      ]
    }
  ],
  findings: [
    {
      _id: 'demo-find-1',
      projectId: 'demo-proj-1',
      filePath: 'src/control_loop.c',
      lineStart: 7,
      lineEnd: 9,
      severity: 'critical',
      cwe: 'CWE-119',
      title: 'Unchecked Buffer Copy (memcpy)',
      description: 'Call to memcpy(sensor_buf, incoming, packet_len) lacks bounds validation.',
      confidence: 0.94,
      status: 'open',
      analysisEngine: 'clang-ast(-nostdinc)+z3-wasm',
      z3Status: 'sat',
      codeSnippet: 'void process_sensor_packet(char *sensor_buf, const char *incoming, int packet_len) {\n    memcpy(sensor_buf, incoming, packet_len);\n}',
      suggestedFixCode: 'if (packet_len > 64) return -1;\nmemcpy(sensor_buf, incoming, packet_len);',
      z3Witness: '; AST-Synthesized Z3 SMT-LIB2 (CWE-119, strictness=standard)\n(declare-const packet_len Int)\n(declare-const sensor_buf_cap Int)\n(assert (= sensor_buf_cap 64))\n(assert (>= packet_len 0))\n(assert (> packet_len sensor_buf_cap)) ; exploit property\n(check-sat) ; -> sat\n(model (packet_len 65) (sensor_buf_cap 64))',
      plainExplanation: 'packet_len can exceed sensor_buf capacity (64 bytes), overwriting adjacent stack memory.',
      fixSuggestion: 'Validate packet_len against destination capacity before memcpy, or migrate to safe Rust slices.',
      repairs: [
        {
          cwe: 'CWE-119',
          category: 'Bounds Safety',
          title: 'Unchecked Buffer Copy (memcpy)',
          beforeConstruct: 'memcpy(sensor_buf, incoming, packet_len);',
          afterConstruct: 'if (packet_len > 64) return -1;',
          beforeLines: [1, 2],
          afterLines: [1, 2],
          explanation: 'Enforces upper bound before copy.',
          verifiedBy: 'z3-sat'
        }
      ],
      candidateFixes: [
        {
          code: 'if (packet_len > 64) return -1;\nmemcpy(sensor_buf, incoming, packet_len);',
          explanation: 'Primary AST+Z3-guided guard for CWE-119.',
          status: 'pending'
        },
        {
          code: 'memcpy_s(sensor_buf, 64, incoming, packet_len);',
          explanation: 'Bounded libc alternative.',
          status: 'pending'
        }
      ],
      reverifyAttempts: 0
    },
    {
      _id: 'demo-find-2',
      projectId: 'demo-proj-1',
      filePath: 'src/control_loop.c',
      lineStart: 11,
      lineEnd: 15,
      severity: 'high',
      cwe: 'CWE-190',
      title: 'Potential Integer Overflow in Allocation Size',
      description: 'Multiplication samples * sizeof(double) can wrap size_t.',
      confidence: 0.91,
      status: 'open',
      analysisEngine: 'clang-ast(-nostdinc)+z3-wasm',
      z3Status: 'sat',
      codeSnippet: 'size_t bytes = samples * sizeof(double);\nchar *frame = malloc(bytes);',
      suggestedFixCode: 'if (samples > SIZE_MAX / (sizeof(double))) return NULL;\nsize_t bytes = samples * sizeof(double);',
      z3Witness: '; AST-Synthesized Integer Overflow SMT-LIB2 (CWE-190)\n(declare-const samples Int)\n(assert (> (* samples 8) 4294967295))\n(check-sat) ; -> sat\n(model (samples 536870912) (elem_size_bytes 8))',
      plainExplanation: 'Large sample counts cause integer wraparound before malloc().',
      fixSuggestion: 'Check samples <= SIZE_MAX / sizeof(double) or use Rust checked_mul().',
      repairs: [],
      candidateFixes: [],
      reverifyAttempts: 0
    }
  ],
  transpilations: [
    {
      _id: 'demo-trans-1',
      projectId: 'demo-proj-1',
      sourceFile: 'src/control_loop.c',
      sourceLanguage: 'c',
      sourceCode: CONTROL_C,
      rustCode: SAFE_RUST,
      ffiShim: FFI_SHIM,
      status: 'completed',
      borrowCheckerStatus: 'pass',
      borrowCheckerErrors: [],
      compilerEngine: 'rustc-2021-sandboxed (demo snapshot)',
      progress: 100,
      repairs: [
        {
          cwe: 'CWE-119',
          category: 'Bounds Safety',
          title: 'Bounds-Checked Slice Copy',
          beforeConstruct: 'memcpy(sensor_buf, incoming, packet_len);',
          afterConstruct: 'sensor_buf[..packet_len].copy_from_slice(&incoming[..packet_len])',
          beforeLines: [7, 7],
          afterLines: [8, 11],
          explanation: 'Enforces length bounds against both source and destination slices before copying.',
          verifiedBy: 'borrow-checker'
        },
        {
          cwe: 'CWE-190',
          category: 'Checked Arithmetic + RAII',
          title: 'Checked Multiplication & Owned Vec',
          beforeConstruct: 'char *frame = malloc(bytes);',
          afterConstruct: 'let alloc_bytes = samples.checked_mul(...)?.ok_or(...)?',
          beforeLines: [12, 12],
          afterLines: [16, 17],
          explanation: 'Replaces raw heap allocation with overflow-safe multiplication and RAII Vec<u8>.',
          verifiedBy: 'borrow-checker'
        },
        {
          cwe: 'CWE-787',
          category: 'Bounds Safety',
          title: 'Bounds-Checked Mutable Indexing',
          beforeConstruct: 'frame[0] = 1;',
          afterConstruct: '*frame.get_mut(0).ok_or(...)? = (1) as u8;',
          beforeLines: [13, 13],
          afterLines: [18, 18],
          explanation: 'Replaces unchecked array write with Option-guarded .get_mut().',
          verifiedBy: 'borrow-checker'
        },
        {
          cwe: 'CWE-416',
          category: 'Ownership & Lifetime',
          title: 'Move-Semantics Deallocation',
          beforeConstruct: 'free(frame);',
          afterConstruct: 'drop(frame)',
          beforeLines: [14, 14],
          afterLines: [19, 19],
          explanation: 'Consumes ownership at drop(); subsequent dereferences fail borrow checking.',
          verifiedBy: 'borrow-checker'
        }
      ]
    }
  ],
  scans: [
    {
      _id: 'demo-scan-1',
      projectId: { _id: 'demo-proj-1', name: 'Flight Control Firmware (Demo)' },
      scope: 'full',
      status: 'completed',
      completedAt: new Date().toISOString(),
      summary: { totalFindings: 2, critical: 1, high: 1, medium: 0, low: 0, info: 0, riskScore: 68, fpRate: 0.071 }
    }
  ],
  wcet: [
    {
      _id: 'demo-wcet-1',
      projectId: 'demo-proj-1',
      architecture: 'armv8',
      mode: 'software_simulated',
      timingMethod: 'STATIC_HEURISTIC',
      staticHeuristicCycles: 3320,
      hilObservedMaxUs: null,
      hilObservedJitterUs: null,
      hardwareAttestation: null,
      overallStatus: 'pass',
      functions: [
        { functionName: 'process_sensor_packet', filePath: 'src/control_loop.c', wcetCycles: 2940, deadlineCycles: 3600, status: 'pass', margin: 660 },
        { functionName: 'allocate_telemetry_frame', filePath: 'src/control_loop.c', wcetCycles: 3320, deadlineCycles: 4100, status: 'pass', margin: 780 }
      ]
    }
  ],
  settings: {
    quantizationLevel: 'int8',
    hardwareProfile: 'cpu',
    z3Strictness: 'standard',
    saeAdvancedMode: false,
    offlineMode: true,
    telemetryDisabled: true,
    maxReverifyAttempts: 3,
    capabilities: {
      clangAst: true,
      z3Wasm: true,
      rustcBorrowChecker: true,
      workerPool: { maxWorkers: 4, activeWorkers: 2, queuedJobs: 0 },
      localLlm: { configured: false, available: false, model: null }
    }
  }
};
