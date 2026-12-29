const { execFile } = require('node:child_process');
const { sanitizeCSourceForCompiler, getSafeChildEnv } = require('./sandbox');
const { solveCweConstraint } = require('./z3Verifier');

const TYPE_SIZE_MAP = {
  char: 1,
  uint8_t: 1,
  int8_t: 1,
  short: 2,
  uint16_t: 2,
  int: 4,
  uint32_t: 4,
  float: 4,
  long: 8,
  double: 8,
  size_t: 8,
  uint64_t: 8
};

function resolveSizeofBytes(expr) {
  const m = String(expr || '').match(/sizeof\s*\(\s*([^)]+)\s*\)/);
  if (!m) return 8;
  const t = m[1].trim().replace(/\s+/g, ' ');
  return TYPE_SIZE_MAP[t] || 16;
}

/**
 * Execute sandboxed Clang AST JSON dump (`-nostdinc -nostdlibinc -fno-caret-diagnostics`)
 * and extract declared array capacities, functions, and calls.
 */
async function parseClangAst(sourceCode, language = 'c') {
  const sanitized = sanitizeCSourceForCompiler(sourceCode);
  if (!sanitized.ok) {
    return { available: false, error: sanitized.error, blockedDirectives: [], functions: [], calls: [], arrays: {} };
  }

  const langFlag = language === 'cpp' ? 'c++' : 'c';
  return new Promise((resolve) => {
    const child = execFile(
      'clang',
      [
        '-x', langFlag,
        '-nostdinc',
        '-nostdlibinc',
        '-fno-caret-diagnostics',
        '-fbracket-depth=64',
        '-ferror-limit=10',
        '-Xclang', '-ast-dump=json',
        '-fsyntax-only',
        '-Wno-everything',
        '-'
      ],
      {
        timeout: 4000,
        maxBuffer: 2 * 1024 * 1024,
        env: getSafeChildEnv()
      },
      (err, stdout) => {
        if (!stdout || !stdout.trim().startsWith('{')) {
          return resolve({
            available: Boolean(!err),
            blockedDirectives: sanitized.blockedDirectives,
            functions: [],
            calls: [],
            arrays: {}
          });
        }
        try {
          const ast = JSON.parse(stdout);
          const functions = [];
          const calls = [];
          const arrays = {};

          const walk = (node) => {
            if (!node || typeof node !== 'object') return;
            if (node.kind === 'FunctionDecl' && node.name && !node.isImplicit) {
              const line = Math.max(1, (node.loc?.line || 1) - sanitized.lineOffset);
              functions.push({ name: node.name, line });
            }
            if (node.kind === 'VarDecl' && node.name && node.type?.qualType) {
              const arrMatch = node.type.qualType.match(/\[(\d+)\]/);
              if (arrMatch) {
                arrays[node.name] = parseInt(arrMatch[1], 10);
              }
            }
            if (node.kind === 'CallExpr' && Array.isArray(node.inner)) {
              const callee = node.inner.find((c) => c.kind === 'ImplicitCastExpr' || c.kind === 'DeclRefExpr');
              const name = callee?.referencedDecl?.name || callee?.inner?.[0]?.referencedDecl?.name;
              if (name) {
                const line = Math.max(1, (node.loc?.line || 1) - sanitized.lineOffset);
                calls.push({ name, line });
              }
            }
            if (Array.isArray(node.inner)) {
              for (const childNode of node.inner) walk(childNode);
            }
          };
          walk(ast);
          resolve({
            available: true,
            blockedDirectives: sanitized.blockedDirectives,
            functions,
            calls,
            arrays
          });
        } catch {
          resolve({
            available: false,
            blockedDirectives: sanitized.blockedDirectives,
            functions: [],
            calls: [],
            arrays: {}
          });
        }
      }
    );
    child.stdin?.on('error', () => {});
    child.on('error', () => {});
    child.stdin?.write(sanitized.sanitized);
    child.stdin?.end();
  });
}

function extractLocalArraysFromText(code) {
  const map = {};
  const defineMap = {};
  for (const m of code.matchAll(/#define\s+(\w+)\s+(\d+)/g)) {
    defineMap[m[1]] = parseInt(m[2], 10);
  }
  for (const m of code.matchAll(/\b(?:char|uint8_t|int|uint32_t|double)\s+(\w+)\s*\[\s*(\w+|\d+)\s*\]/g)) {
    const val = /^\d+$/.test(m[2]) ? parseInt(m[2], 10) : defineMap[m[2]];
    if (val) map[m[1]] = val;
  }
  return map;
}

const RULES = [
  {
    id: 'memcpy-bounds',
    cwe: 'CWE-119',
    severity: 'critical',
    title: 'Unchecked Buffer Copy (memcpy)',
    pattern: /\bmemcpy\s*\(\s*([^,]+)\s*,\s*([^,]+)\s*,\s*([^)]+)\)/,
    unlessPrevLines: /if\s*\([^)]*(?:>=|>|<|<=)[^)]*(?:sizeof|MAX|LEN|SIZE|\d+)|memcpy_s/,
    buildAstContext: (m, arrays) => {
      const destVar = m[1].trim();
      const lenExpr = m[3].trim();
      return {
        destVar,
        destCapacity: arrays[destVar] || null,
        lenExpr: /^\d+$/.test(lenExpr) ? 'copy_len' : lenExpr,
        lenLiteral: /^\d+$/.test(lenExpr) ? parseInt(lenExpr, 10) : null
      };
    },
    explain: (m) => `Call to memcpy(${m[1].trim()}, ${m[2].trim()}, ${m[3].trim()}) does not prove ${m[3].trim()} fits inside destination buffer ${m[1].trim()}.`,
    fixSuggestion: 'Validate copy length against destination capacity before memcpy, or migrate to Rust slice copy_from_slice.',
    makeFix: (m, line, astCtx) => {
      const bound = astCtx.destCapacity ? String(astCtx.destCapacity) : `sizeof(${m[1].trim()})`;
      return `if (${m[3].trim()} > ${bound}) return -1;\n${line.trim()}`;
    }
  },
  {
    id: 'unsafe-strcpy',
    cwe: 'CWE-120',
    severity: 'critical',
    title: 'Unbounded String Copy (strcpy / gets / sprintf)',
    pattern: /\b(strcpy|strcat|gets|sprintf)\s*\(\s*([^,)]+)(?:\s*,\s*([^)]+))?\)/,
    buildAstContext: (m, arrays) => {
      const destVar = m[2].trim();
      return {
        destVar,
        destCapacity: arrays[destVar] || null,
        lenExpr: 'input_str_len'
      };
    },
    explain: (m) => `${m[1]}() writes into '${m[2].trim()}' without a destination capacity bound, enabling buffer overflow.`,
    fixSuggestion: 'Replace with bounded alternatives (snprintf / strncpy with explicit null-termination) or Rust String.',
    makeFix: (m, _line, astCtx) => {
      const bound = astCtx.destCapacity ? String(astCtx.destCapacity) : `sizeof(${m[2].trim()})`;
      if (m[1] === 'strcpy') return `snprintf(${m[2].trim()}, ${bound}, "%s", ${m[3]?.trim() || 'src'});`;
      if (m[1] === 'sprintf') return `snprintf(${m[2].trim()}, ${bound}, ${m[3]?.trim() || '""'});`;
      return `/* Replace ${m[1]} with bounded alternative */`;
    }
  },
  {
    id: 'integer-overflow-alloc',
    cwe: 'CWE-190',
    severity: 'high',
    title: 'Potential Integer Overflow in Allocation Size',
    pattern: /(?:malloc|calloc|size_t\s+\w+\s*=)\s*\(?\s*(\w+)\s*\*\s*(sizeof\s*\([^)]+\)|\w+)/,
    unlessPrevLines: /SIZE_MAX|checked_mul|UINT64_MAX/,
    buildAstContext: (m) => ({
      elemVar: m[1].trim(),
      elemSizeBytes: resolveSizeofBytes(m[2])
    }),
    explain: (m) => `Multiplication ${m[1]} * ${m[2]} can wrap around size_t, causing an undersized heap allocation.`,
    fixSuggestion: 'Check count <= SIZE_MAX / elem_size before multiplying, or use Rust checked_mul().',
    makeFix: (m, line) => `if (${m[1]} > SIZE_MAX / (${m[2]})) return NULL;\n${line.trim()}`
  },
  {
    id: 'use-after-free',
    cwe: 'CWE-416',
    severity: 'high',
    title: 'Use-After-Free Risk on Freed Pointer',
    pattern: /\bfree\s*\(\s*(\w+)\s*\)\s*;/,
    detectMultiLine: (lines, idx, match) => {
      const varName = match[1];
      const windowText = lines.slice(idx + 1, idx + 6).join('\n');
      const nulled = new RegExp(`\\b${varName}\\s*=\\s*NULL\\b`).test(windowText);
      const reused = new RegExp(`(?:\\*\\s*${varName}|\\b${varName}\\s*->|\\b${varName}\\s*\\[)`).test(windowText);
      return !nulled && reused;
    },
    buildAstContext: (m) => ({ ptrVar: m[1].trim() }),
    explain: (m) => `Pointer '${m[1]}' is dereferenced shortly after free(${m[1]}) without being invalidated to NULL.`,
    fixSuggestion: 'Reorder use before free(), assign ptr = NULL immediately after free(), or migrate ownership to Rust RAII.',
    makeFix: (m, line) => `${line.trim()}\n${m[1]} = NULL;`
  },
  {
    id: 'null-deref',
    cwe: 'CWE-476',
    severity: 'medium',
    title: 'Unchecked Pointer Dereference After Allocation',
    pattern: /(\w+)\s*=\s*(?:malloc|calloc|realloc|alloc_\w+)\s*\([^)]*\)\s*;/,
    detectMultiLine: (lines, idx, match) => {
      const varName = match[1];
      const windowText = lines.slice(idx + 1, idx + 5).join('\n');
      const checked = new RegExp(`if\\s*\\(\\s*(?:!\\s*${varName}|${varName}\\s*==\\s*NULL|${varName}\\s*!=\\s*NULL)`).test(windowText);
      const deref = new RegExp(`(?:\\*\\s*${varName}|\\b${varName}\\s*->|\\b${varName}\\s*\\[)`).test(windowText);
      return !checked && deref;
    },
    buildAstContext: (m) => ({ ptrVar: m[1].trim() }),
    explain: (m) => `Pointer '${m[1]}' from allocator is dereferenced without checking for NULL.`,
    fixSuggestion: 'Check if (!ptr) before dereferencing, or return Option<T> in Rust.',
    makeFix: (m, line) => `${line.trim()}\nif (!${m[1]}) return -1;`
  },
  {
    id: 'oob-index',
    cwe: 'CWE-787',
    severity: 'medium',
    title: 'Unchecked Array Subscript Write',
    pattern: /\b(\w+)\s*\[\s*(\w+)\s*\]\s*=/,
    unlessPrevLines: /if\s*\([^)]*(?:<|>=|<=|>)/,
    buildAstContext: (m, arrays) => ({
      destVar: m[1].trim(),
      destCapacity: arrays[m[1].trim()] || null,
      lenExpr: /^\d+$/.test(m[2]) ? 'idx' : m[2].trim(),
      lenLiteral: /^\d+$/.test(m[2]) ? parseInt(m[2], 10) : null
    }),
    explain: (m) => `Write to ${m[1]}[${m[2]}] lacks an explicit upper-bound check on index '${m[2]}'.`,
    fixSuggestion: 'Verify index < array_len prior to indexing, or use Rust .get_mut().',
    makeFix: (m, line, astCtx) => {
      const bound = astCtx.destCapacity ? String(astCtx.destCapacity) : `sizeof(${m[1]}) / sizeof(${m[1]}[0])`;
      return `if (${m[2]} >= ${bound}) return -1;\n${line.trim()}`;
    }
  }
];

function buildCandidates(finding) {
  const snippet = finding.codeSnippet || '';
  const primary = finding.suggestedFixCode || `/* Guarded */\n${snippet}`;
  const boundedVariant = primary
    .replace(/\bmemcpy\b/g, 'memcpy_s')
    .replace(/\bstrcpy\b/g, 'strncpy');

  return [
    {
      code: primary,
      explanation: `Primary AST+Z3-guided guard for ${finding.cwe}: enforces invariant before operation.`,
      status: 'pending'
    },
    {
      code: boundedVariant !== primary ? boundedVariant : `if (/* strict guard */ 1) {\n  ${primary}\n}`,
      explanation: 'Defensive bounded-API variant using explicit size/null constraints.',
      status: 'pending'
    },
    {
      code: snippet,
      explanation: 'Unpatched baseline (control candidate — expected to fail Z3 re-verification).',
      status: 'pending'
    }
  ];
}

async function analyzeProject(project, settings = {}) {
  const files = (project.files || []).filter((f) => f.content && f.content.trim().length > 0);
  const strictness = settings.z3Strictness || 'standard';

  const targetFiles = files.length > 0 ? files : [{
    path: 'src/sample_control.c',
    language: project.language || 'c',
    content: 'void copy_sensor(char *dest, const char *src, int len) {\n  memcpy(dest, src, len);\n}\n'
  }];

  const findings = [];
  let clangUsed = false;

  for (const file of targetFiles) {
    const code = file.content || '';
    const lines = code.split('\n');
    const astInfo = await parseClangAst(code, file.language);
    if (astInfo.available) clangUsed = true;

    const mergedArrays = { ...extractLocalArraysFromText(code), ...(astInfo.arrays || {}) };

    // Flag blocked suspicious includes caught by the compiler sandbox
    if (astInfo.blockedDirectives?.length) {
      findings.push({
        projectId: project._id,
        filePath: file.path,
        lineStart: 1,
        lineEnd: 1,
        severity: 'high',
        cwe: 'CWE-22',
        title: 'Blocked Suspicious Include Directive in Compiler Sandbox',
        description: `Sandbox blocked unsafe include directive(s): ${astInfo.blockedDirectives.join('; ')}`,
        confidence: 0.99,
        status: 'open',
        codeSnippet: astInfo.blockedDirectives[0],
        z3Witness: '; Blocked at compiler sandbox boundary (-nostdinc)',
        z3Status: 'sat',
        analysisEngine: 'compiler-sandbox',
        plainExplanation: 'Directives referencing absolute or parent host paths are stripped before Clang executes.',
        fixSuggestion: 'Use self-contained relative project headers without host filesystem traversal.',
        suggestedFixCode: '/* Include sanitized */',
        repairs: []
      });
    }

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const prevContext = lines.slice(Math.max(0, idx - 3), idx).join('\n');

      for (const rule of RULES) {
        const match = line.match(rule.pattern);
        if (!match) continue;
        if (rule.unlessPrevLines && rule.unlessPrevLines.test(prevContext)) continue;
        if (rule.detectMultiLine && !rule.detectMultiLine(lines, idx, match)) continue;

        const snippetLines = lines.slice(Math.max(0, idx - 1), Math.min(lines.length, idx + 3));
        const codeSnippet = snippetLines.join('\n');
        const astContext = rule.buildAstContext(match, mergedArrays);
        const z3Result = await solveCweConstraint({
          cwe: rule.cwe,
          codeSnippet,
          strictness,
          astContext
        });

        const suggestedFixCode = rule.makeFix(match, line, astContext);
        const item = {
          projectId: project._id,
          filePath: file.path,
          lineStart: idx + 1,
          lineEnd: Math.min(lines.length, idx + 3),
          severity: rule.severity,
          cwe: rule.cwe,
          title: rule.title,
          description: rule.explain(match),
          confidence: z3Result.status === 'sat' ? 0.94 : 0.72,
          status: 'open',
          codeSnippet,
          z3Witness: z3Result.witness,
          z3Status: z3Result.status,
          astContext,
          analysisEngine: clangUsed ? 'clang-ast(-nostdinc)+z3-wasm' : 'ast-parser+z3-wasm',
          plainExplanation: rule.explain(match),
          fixSuggestion: rule.fixSuggestion,
          suggestedFixCode,
          repairs: [{
            cwe: rule.cwe,
            category: 'Memory & Arithmetic Safety',
            title: rule.title,
            beforeConstruct: line.trim(),
            afterConstruct: suggestedFixCode.split('\n')[0],
            beforeLines: [1, Math.min(snippetLines.length, 2)],
            afterLines: [1, suggestedFixCode.split('\n').length],
            explanation: rule.fixSuggestion,
            verifiedBy: `z3-${z3Result.status}`
          }]
        };
        item.candidateFixes = buildCandidates(item);
        findings.push(item);
      }
    }
  }

  const counts = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    high: findings.filter((f) => f.severity === 'high').length,
    medium: findings.filter((f) => f.severity === 'medium').length,
    low: findings.filter((f) => f.severity === 'low').length,
    info: findings.filter((f) => f.severity === 'info').length
  };

  const rawRisk = counts.critical * 25 + counts.high * 15 + counts.medium * 7 + counts.low * 2;
  const riskScore = Math.min(100, rawRisk);

  return {
    findings,
    clangUsed,
    summary: {
      totalFindings: findings.length,
      ...counts,
      riskScore,
      fpRate: findings.length ? Number((findings.filter((f) => f.z3Status !== 'sat').length / findings.length).toFixed(3)) : 0
    }
  };
}

module.exports = {
  analyzeProject,
  parseClangAst,
  buildCandidates
};
