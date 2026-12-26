/**
 * Optional local Ollama GGUF model adapter for plain-language explanation enrichment.
 * Disabled by default unless AEGIS_OLLAMA_MODEL is configured explicitly.
 */
async function checkOllamaStatus() {
  const model = process.env.AEGIS_OLLAMA_MODEL || '';
  const url = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
  if (!model) {
    return { configured: false, available: false, model: null };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(`${url}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { configured: true, available: false, model };
    const data = await res.json();
    const hasModel = (data.models || []).some((m) => m.name === model || m.name.startsWith(model));
    return { configured: true, available: hasModel, model };
  } catch {
    return { configured: true, available: false, model };
  }
}

module.exports = { checkOllamaStatus };
