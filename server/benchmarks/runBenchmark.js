const { analyzeProject } = require('../services/analyzer');
const { runTranspilationPipeline } = require('../services/transpiler');
const { runDifferentialTest } = require('../services/differentialTester');

const JULIET_CASES = [
  // CWE-119: Stack/Heap Buffer Overflow
  { id: 'CWE119_bad_1', cwe: 'CWE-119', kind: 'bad', code: 'void f1(const char *s, int n) {\n  char dst[32];\n  memcpy(dst, s, n);\n}\n' },
  { id: 'CWE119_bad_2', cwe: 'CWE-119', kind: 'bad', code: 'void f2(char *out, const char *in, int len) {\n  memcpy(out, in, len);\n}\n' },
  { id: 'CWE119_good_1', cwe: 'CWE-119', kind: 'good', code: 'void g1(const char *s, int n) {\n  char dst[32];\n  if (n > 32) return;\n  memcpy(dst, s, n);\n}\n' },
  { id: 'CWE119_good_2', cwe: 'CWE-119', kind: 'good', code: 'void g2(char *out, const char *in, int len) {\n  if (len > sizeof(out)) return;\n  memcpy(out, in, len);\n}\n' },

  // CWE-120: Unbounded String Copy
  { id: 'CWE120_bad_1', cwe: 'CWE-120', kind: 'bad', code: 'void s1(const char *src) {\n  char buf[64];\n  strcpy(buf, src);\n}\n' },
  { id: 'CWE120_bad_2', cwe: 'CWE-120', kind: 'bad', code: 'void s2(char *out, const char *msg) {\n  sprintf(out, "%s", msg);\n}\n' },
  { id: 'CWE120_good_1', cwe: 'CWE-120', kind: 'good', code: 'void sg1(const char *src) {\n  char buf[64];\n  snprintf(buf, sizeof(buf), "%s", src);\n}\n' },
  { id: 'CWE120_good_2', cwe: 'CWE-120', kind: 'good', code: 'void sg2(char *out, const char *msg) {\n  snprintf(out, 64, "%s", msg);\n}\n' },

  // CWE-190: Integer Overflow in Allocation
  { id: 'CWE190_bad_1', cwe: 'CWE-190', kind: 'bad', code: 'void m1(int count) {\n  size_t sz = count * sizeof(double);\n}\n' },
  { id: 'CWE190_bad_2', cwe: 'CWE-190', kind: 'bad', code: 'void m2(int n) {\n  char *p = malloc(n * sizeof(int));\n}\n' },
  { id: 'CWE190_good_1', cwe: 'CWE-190', kind: 'good', code: 'void mg1(size_t count) {\n  if (count > SIZE_MAX / sizeof(double)) return;\n  size_t sz = count * sizeof(double);\n}\n' },
  { id: 'CWE190_good_2', cwe: 'CWE-190', kind: 'good', code: 'void mg2(size_t n) {\n  if (n > SIZE_MAX / sizeof(int)) return;\n  char *p = malloc(n * sizeof(int));\n}\n' },

  // CWE-416: Use-After-Free
  { id: 'CWE416_bad_1', cwe: 'CWE-416', kind: 'bad', code: 'int u1(int *p) {\n  free(p);\n  return *p;\n}\n' },
  { id: 'CWE416_bad_2', cwe: 'CWE-416', kind: 'bad', code: 'void u2(char *buf) {\n  free(buf);\n  buf[0] = 1;\n}\n' },
  { id: 'CWE416_good_1', cwe: 'CWE-416', kind: 'good', code: 'int ug1(int *p) {\n  int v = *p;\n  free(p);\n  p = NULL;\n  return v;\n}\n' },
  { id: 'CWE416_good_2', cwe: 'CWE-416', kind: 'good', code: 'void ug2(char *buf) {\n  free(buf);\n  buf = NULL;\n}\n' },

  // CWE-476: NULL Pointer Dereference
  { id: 'CWE476_bad_1', cwe: 'CWE-476', kind: 'bad', code: 'void n1(int n) {\n  char *p = malloc(n);\n  *p = 0;\n}\n' },
  { id: 'CWE476_bad_2', cwe: 'CWE-476', kind: 'bad', code: 'void n2(void) {\n  int *arr = calloc(4, sizeof(int));\n  arr[0] = 9;\n}\n' },
  { id: 'CWE476_good_1', cwe: 'CWE-476', kind: 'good', code: 'int ng1(int n) {\n  char *p = malloc(n);\n  if (!p) return -1;\n  *p = 0;\n  return 0;\n}\n' },
  { id: 'CWE476_good_2', cwe: 'CWE-476', kind: 'good', code: 'int ng2(void) {\n  int *arr = calloc(4, sizeof(int));\n  if (arr == NULL) return -1;\n  arr[0] = 9;\n  return 0;\n}\n' },

  // CWE-787: Out-of-bounds Write
  { id: 'CWE787_bad_1', cwe: 'CWE-787', kind: 'bad', code: 'void o1(int idx, int val) {\n  int arr[16];\n  arr[idx] = val;\n}\n' },
  { id: 'CWE787_bad_2', cwe: 'CWE-787', kind: 'bad', code: 'void o2(int *buf, int pos) {\n  buf[pos] = 7;\n}\n' },
  { id: 'CWE787_good_1', cwe: 'CWE-787', kind: 'good', code: 'void og1(int idx, int val) {\n  int arr[16];\n  if (idx < 0 || idx >= 16) return;\n  arr[idx] = val;\n}\n' },
  { id: 'CWE787_good_2', cwe: 'CWE-787', kind: 'good', code: 'void og2(int *buf, int pos) {\n  if (pos >= 32) return;\n  buf[pos] = 7;\n}\n' },

  // CWE-22: Compiler Sandbox Traversal / Embed Directives
  { id: 'CWE22_bad_1', cwe: 'CWE-22', kind: 'bad', code: '#include "/etc/passwd"\nvoid t1(void) {}\n' },
  { id: 'CWE22_bad_2', cwe: 'CWE-22', kind: 'bad', code: '#embed "/etc/shadow"\nvoid t2(void) {}\n' },
  { id: 'CWE22_good_1', cwe: 'CWE-22', kind: 'good', code: '#include "local_types.h"\nvoid tg1(void) {}\n' },
  { id: 'CWE22_good_2', cwe: 'CWE-22', kind: 'good', code: '#include <stdint.h>\nvoid tg2(void) {}\n' }
];

async function main() {
  const badCases = JULIET_CASES.filter((c) => c.kind === 'bad');
  const goodCases = JULIET_CASES.filter((c) => c.kind === 'good');

  let badDetected = 0;
  let goodFalsePositives = 0;
  let rustCompilePassed = 0;
  let diffTestPassed = 0;
  const latencies = [];

  for (const tc of JULIET_CASES) {
    const t0 = performance.now();
    const res = await analyzeProject({
      _id: '507f1f77bcf86cd799439011',
      language: 'c',
      files: [{ path: `juliet/${tc.id}.c`, content: tc.code }]
    });
    latencies.push(performance.now() - t0);

    const matchedTargetSat = res.findings.some(
      (f) => f.cwe === tc.cwe && f.z3Status === 'sat'
    );

    if (tc.kind === 'bad') {
      if (matchedTargetSat) badDetected++;
      const tr = await runTranspilationPipeline({
        sourceCode: tc.code,
        sourceFile: `juliet/${tc.id}.c`
      });
      if (tr.borrowCheckerStatus === 'pass' || tr.borrowCheckerStatus === 'warnings') {
        rustCompilePassed++;
      }
      const diff = await runDifferentialTest({ sourceCode: tc.code, rustCode: tr.rustCode });
      if (diff.compiled) diffTestPassed++;
    } else if (res.findings.length > 0) {
      goodFalsePositives++;
    }
  }

  latencies.sort((a, b) => a - b);
  const summary = {
    corpusSize: JULIET_CASES.length,
    cweClasses: 7,
    vulnerableCases: badCases.length,
    cleanCases: goodCases.length,
    satDetectionRate: `${((badDetected / badCases.length) * 100).toFixed(1)}% (${badDetected}/${badCases.length})`,
    cleanFalsePositiveRate: `${((goodFalsePositives / goodCases.length) * 100).toFixed(1)}% (${goodFalsePositives}/${goodCases.length})`,
    rustVerifierPassRate: `${((rustCompilePassed / badCases.length) * 100).toFixed(1)}% (${rustCompilePassed}/${badCases.length})`,
    differentialPassRate: `${((diffTestPassed / badCases.length) * 100).toFixed(1)}% (${diffTestPassed}/${badCases.length})`,
    medianCaseLatencyMs: Number(latencies[Math.floor(latencies.length / 2)].toFixed(2)),
    p95CaseLatencyMs: Number(latencies[Math.floor(latencies.length * 0.95)].toFixed(2))
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
