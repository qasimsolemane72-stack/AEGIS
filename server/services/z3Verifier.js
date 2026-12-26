const { init } = require('z3-solver');

let z3RuntimePromise = null;

async function getZ3() {
  if (!z3RuntimePromise) {
    z3RuntimePromise = init();
  }
  return z3RuntimePromise;
}

function sanitizeIdent(name, fallback) {
  const clean = String(name || '').replace(/[^a-zA-Z0-9_]/g, '_');
  return clean && /^[a-zA-Z_]/.test(clean) ? clean : fallback;
}

/**
 * Extract symbolic guard facts from C/C++ code snippet or AST context.
 */
function extractGuardsFromSnippet(snippet, astContext = {}) {
  const guards = Array.isArray(astContext.guardConstraints) ? [...astContext.guardConstraints] : [];
  const code = String(snippet || '');

  // Detect explicit upper-bound return/clamp guards: if (len > cap) return ...; or if (len <= cap) ...
  const upperReturn = code.match(/if\s*\(\s*(\w+)\s*(>|>=)\s*(sizeof\s*\([^)]+\)|\w+|\d+)\s*\)\s*(?:\{[^}]*)?return\b/);
  if (upperReturn) {
    guards.push({ kind: 'upper_guard', variable: upperReturn[1], boundExpr: upperReturn[3] });
  }
  const safeIf = code.match(/if\s*\(\s*(\w+)\s*(<|<=)\s*(sizeof\s*\([^)]+\)|\w+|\d+)\s*\)/);
  if (safeIf) {
    guards.push({ kind: 'upper_guard', variable: safeIf[1], boundExpr: safeIf[3] });
  }
  if (/memcpy_s|strncpy|snprintf|\.copy_from_slice|\.get_mut\s*\(|\.get\s*\(/.test(code)) {
    guards.push({ kind: 'bounded_api' });
  }
  if (/SIZE_MAX|checked_mul|UINT64_MAX|if\s*\([^)]*\/[^)]*sizeof/i.test(code)) {
    guards.push({ kind: 'overflow_guard' });
  }
  return guards;
}

/**
 * Synthesize and solve an SMT-LIB2 constraint system from Clang AST metadata + code snippet.
 */
async function solveCweConstraint({ cwe = 'CWE-119', codeSnippet = '', strictness = 'standard', astContext = {} }) {
  const { Context } = await getZ3();
  const Z3 = new Context('aegis');
  const solver = new Z3.Solver();
  const snippet = String(codeSnippet || '');
  const guards = extractGuardsFromSnippet(snippet, astContext);

  const defaultCap = strictness === 'strict' ? 64 : 256;

  if (cwe === 'CWE-119' || cwe === 'CWE-120' || cwe === 'CWE-787' || cwe === 'CWE-125') {
    const lenSymName = sanitizeIdent(astContext.lenExpr, 'len');
    const capSymName = `${sanitizeIdent(astContext.destVar, 'dest')}_cap`;
    const lenVar = Z3.Int.const(lenSymName);
    const capVar = Z3.Int.const(capSymName);

    const declaredCap = Number.isFinite(astContext.destCapacity) && astContext.destCapacity > 0
      ? astContext.destCapacity
      : defaultCap;

    solver.add(capVar.eq(declaredCap));
    if (Number.isFinite(astContext.lenLiteral)) {
      solver.add(lenVar.eq(astContext.lenLiteral));
    } else {
      solver.add(lenVar.ge(0));
    }

    const hasUpperGuard = guards.some(
      (g) => g.kind === 'bounded_api' || (g.kind === 'upper_guard' && (!astContext.lenExpr || g.variable === astContext.lenExpr || g.variable === lenSymName))
    );

    if (hasUpperGuard) {
      // Guard invariant enforces len <= cap along reachable copy path
      solver.add(lenVar.le(capVar));
    }

    // Exploit property: length reaches or exceeds buffer capacity (for OOB write index >= cap, else len > cap)
    const exploitCond = cwe === 'CWE-787' || cwe === 'CWE-125'
      ? lenVar.ge(capVar)
      : lenVar.gt(capVar);
    solver.add(exploitCond);

    const res = await solver.check();
    const opStr = cwe === 'CWE-787' || cwe === 'CWE-125' ? '>=' : '>';
    const lines = [
      `; AST-Synthesized Z3 SMT-LIB2 (${cwe}, strictness=${strictness})`,
      `(declare-const ${lenSymName} Int)`,
      `(declare-const ${capSymName} Int)`,
      `(assert (= ${capSymName} ${declaredCap}))`,
      ...(Number.isFinite(astContext.lenLiteral) ? [`(assert (= ${lenSymName} ${astContext.lenLiteral}))`] : [`(assert (>= ${lenSymName} 0))`]),
      ...(hasUpperGuard ? [`(assert (<= ${lenSymName} ${capSymName})) ; guard invariant`] : []),
      `(assert (${opStr} ${lenSymName} ${capSymName})) ; exploit property`,
      `(check-sat) ; -> ${res}`
    ];

    if (res === 'sat') {
      const model = solver.model();
      lines.push(`(model (${lenSymName} ${model.eval(lenVar).toString()}) (${capSymName} ${model.eval(capVar).toString()}))`);
    }
    return { status: res === 'sat' ? 'sat' : 'unsat', witness: lines.join('\n') };
  }

  if (cwe === 'CWE-190') {
    const countName = sanitizeIdent(astContext.elemVar, 'count');
    const countVar = Z3.Int.const(countName);
    const elemBytes = Number.isFinite(astContext.elemSizeBytes) && astContext.elemSizeBytes > 0
      ? astContext.elemSizeBytes
      : 8;
    const elemVar = Z3.Int.const('elem_size_bytes');
    const limit = strictness === 'strict' ? 65535 : 4294967295;
    const maxVar = Z3.Int.const('SIZE_MAX_LIMIT');

    solver.add(countVar.gt(0));
    solver.add(elemVar.eq(elemBytes));
    solver.add(maxVar.eq(limit));

    const hasOverflowGuard = guards.some((g) => g.kind === 'overflow_guard');
    if (hasOverflowGuard) {
      solver.add(countVar.le(Z3.Int.val(Math.floor(limit / elemBytes))));
    }
    solver.add(countVar.mul(elemVar).gt(maxVar));

    const res = await solver.check();
    const lines = [
      `; AST-Synthesized Integer Overflow SMT-LIB2 (${cwe})`,
      `(declare-const ${countName} Int)`,
      `(declare-const elem_size_bytes Int)`,
      `(assert (= elem_size_bytes ${elemBytes}))`,
      ...(hasOverflowGuard ? [`(assert (<= ${countName} ${Math.floor(limit / elemBytes)})) ; checked_mul / SIZE_MAX guard`] : []),
      `(assert (> (* ${countName} elem_size_bytes) ${limit}))`,
      `(check-sat) ; -> ${res}`
    ];
    if (res === 'sat') {
      const model = solver.model();
      lines.push(`(model (${countName} ${model.eval(countVar).toString()}) (elem_size_bytes ${elemBytes}))`);
    }
    return { status: res === 'sat' ? 'sat' : 'unsat', witness: lines.join('\n') };
  }

  if (cwe === 'CWE-416') {
    const ptrName = sanitizeIdent(astContext.ptrVar, 'ptr');
    const freed = Z3.Bool.const(`${ptrName}_freed`);
    const accessed = Z3.Bool.const(`${ptrName}_deref_after_free`);
    const invalidated = Z3.Bool.const(`${ptrName}_invalidated`);

    const safeNulling = new RegExp(`free\\s*\\(\\s*${ptrName}\\s*\\)\\s*;[\\s\\S]*\\b${ptrName}\\s*=\\s*NULL\\b`).test(snippet)
      || /\bdrop\s*\(/.test(snippet);

    solver.add(freed.eq(true));
    solver.add(accessed.eq(true));
    solver.add(invalidated.eq(safeNulling));
    solver.add(freed.and(accessed).and(invalidated.not()));

    const res = await solver.check();
    return {
      status: res === 'sat' ? 'sat' : 'unsat',
      witness: [
        `; AST-Synthesized Use-After-Free SMT-LIB2 (${cwe})`,
        `(declare-const ${ptrName}_freed Bool)`,
        `(declare-const ${ptrName}_deref_after_free Bool)`,
        `(declare-const ${ptrName}_invalidated Bool)`,
        `(assert (and ${ptrName}_freed ${ptrName}_deref_after_free (not ${ptrName}_invalidated)))`,
        `(check-sat) ; -> ${res}`
      ].join('\n')
    };
  }

  if (cwe === 'CWE-476') {
    const ptrName = sanitizeIdent(astContext.ptrVar, 'ptr');
    const isNull = Z3.Bool.const(`${ptrName}_is_null`);
    const deref = Z3.Bool.const(`${ptrName}_dereferenced`);
    const guarded = Z3.Bool.const(`${ptrName}_null_guarded`);

    const hasNullGuard = new RegExp(`if\\s*\\(\\s*(?:!\\s*${ptrName}|${ptrName}\\s*==\\s*NULL|${ptrName}\\s*!=\\s*NULL)`).test(snippet)
      || /\.ok_or|\.is_none\(\)|Option</.test(snippet);

    solver.add(isNull.eq(true));
    solver.add(deref.eq(true));
    solver.add(guarded.eq(hasNullGuard));
    solver.add(isNull.and(deref).and(guarded.not()));

    const res = await solver.check();
    return {
      status: res === 'sat' ? 'sat' : 'unsat',
      witness: [
        `; AST-Synthesized Null Dereference SMT-LIB2 (${cwe})`,
        `(declare-const ${ptrName}_is_null Bool)`,
        `(declare-const ${ptrName}_null_guarded Bool)`,
        `(assert (and ${ptrName}_is_null (not ${ptrName}_null_guarded)))`,
        `(check-sat) ; -> ${res}`
      ].join('\n')
    };
  }

  const unsafe = Z3.Bool.const('unsafe_path');
  const guarded = /snprintf|return\s+-1|return\s+ERR|if\s*\(/i.test(snippet);
  solver.add(unsafe.eq(!guarded));
  solver.add(unsafe.eq(true));
  const res = await solver.check();
  return {
    status: res === 'sat' ? 'sat' : 'unsat',
    witness: `; AST-Synthesized Reachability Check (${cwe})\n(check-sat) ; -> ${res}`
  };
}

async function verifyCandidatePatch(finding, candidateCode, strictness = 'standard') {
  const result = await solveCweConstraint({
    cwe: finding.cwe,
    codeSnippet: candidateCode,
    strictness,
    astContext: finding.astContext || {}
  });
  return {
    passed: result.status === 'unsat',
    status: result.status,
    z3Output: result.witness
  };
}

module.exports = {
  solveCweConstraint,
  verifyCandidatePatch
};
