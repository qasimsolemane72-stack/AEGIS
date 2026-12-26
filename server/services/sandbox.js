const MAX_SOURCE_BYTES = 256 * 1024;
const MAX_SOURCE_LINES = 5000;

/**
 * Strip/block file-including preprocessor directives (#include, #include_next,
 * C23 #embed, __has_include, __has_embed) and enforce size/line limits before
 * passing untrusted source code to clang.
 */
function sanitizeCSourceForCompiler(sourceCode) {
  const raw = String(sourceCode || '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_SOURCE_BYTES) {
    return { ok: false, error: 'Source exceeds 256 KB compiler sandbox limit', sanitized: '', blockedDirectives: [] };
  }
  const lines = raw.split('\n');
  if (lines.length > MAX_SOURCE_LINES) {
    return { ok: false, error: 'Source exceeds 5000-line compiler sandbox limit', sanitized: '', blockedDirectives: [] };
  }

  const blockedDirectives = [];
  const safeLines = lines.map((line) => {
    const trimmed = line.trim();
    const isFileDirective =
      /^#\s*(include|include_next|import|embed)\b/i.test(trimmed) ||
      /__(?:has_include|has_embed)\s*\(/i.test(trimmed);

    if (isFileDirective) {
      if (
        /^#\s*embed\b|__has_embed\s*\(/i.test(trimmed) ||
        /(\/|\.\.|\\|etc|passwd|shadow|proc|var)/i.test(trimmed)
      ) {
        blockedDirectives.push(trimmed);
      }
      // Replace directive with a comment line so line numbers stay aligned under -nostdinc
      return '/* [sandbox: file directive stripped under -nostdinc] */';
    }
    return line;
  });

  const prelude = 'typedef unsigned long size_t; typedef unsigned char uint8_t; typedef long ssize_t; #define NULL ((void*)0)\n';
  return {
    ok: true,
    sanitized: prelude + safeLines.join('\n'),
    lineOffset: 1,
    blockedDirectives
  };
}

/**
 * Reject Rust file-inclusion macros, external #[path = "..."] module attributes,
 * and unstable compiler feature attributes before invoking rustc.
 */
function sanitizeRustSourceForCompiler(rustCode) {
  const raw = String(rustCode || '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_SOURCE_BYTES) {
    return { ok: false, error: 'Rust source exceeds 256 KB compiler sandbox limit', blockedMacros: [] };
  }
  const dangerous = [
    /\binclude!\s*\(/,
    /\binclude_str!\s*\(/,
    /\binclude_bytes!\s*\(/,
    /\boption_env!\s*\(/,
    /\benv!\s*\(/,
    /#\s*\[\s*path\s*=/s,
    /#!\s*\[\s*feature\s*\(/
  ];
  const blockedMacros = [];
  for (const re of dangerous) {
    const m = raw.match(re);
    if (m) blockedMacros.push(m[0]);
  }
  if (blockedMacros.length > 0) {
    return {
      ok: false,
      error: `Compiler sandbox rejected restricted directive/macro: ${blockedMacros.join(', ')}`,
      blockedMacros
    };
  }
  return { ok: true, blockedMacros: [] };
}

function getSafeChildEnv() {
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    LANG: 'C.UTF-8'
  };
}

module.exports = {
  MAX_SOURCE_BYTES,
  MAX_SOURCE_LINES,
  sanitizeCSourceForCompiler,
  sanitizeRustSourceForCompiler,
  getSafeChildEnv
};
