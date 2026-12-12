// Shared NVIDIA chat helper. Files starting with "_" are not routes on Vercel.
//
// NVIDIA retires models and not every listed model is open to every API key,
// so we try a list of candidates, skip the ones that are gone or unavailable,
// and remember the first one that works while this server instance is warm.
// Set NVIDIA_MODELS (comma-separated) in Vercel to override the list.

const ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";

const DEFAULT_MODELS = [
  "nvidia/nemotron-3.5-bolt-e4b",
  "z-ai/glm-5.3-flash",
  "minimaxai/minimax-m3.1-flash",
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "mistralai/mistral-large-4-1t-a52b",
  "google/gemma-3-12b-it",
  "google/gemma-3-4b-it"
];

let lastGood = null;

function candidates() {
  const fromEnv = (process.env.NVIDIA_MODELS || "").split(",").map(s => s.trim()).filter(Boolean);
  const list = fromEnv.length ? fromEnv : DEFAULT_MODELS;
  return lastGood && list.includes(lastGood) ? [lastGood, ...list.filter(m => m !== lastGood)] : list;
}

// Some newer models "think" out loud first; keep only the answer.
function clean(text) {
  return String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export async function chat(prompt, key, { temperature = 0.2, maxTokens = 400, timeoutMs = 8000, budgetMs = 12000 } = {}) {
  const started = Date.now();
  const errors = [];
  let status = 503;

  for (const model of candidates()) {
    const left = budgetMs - (Date.now() - started);
    if (left < 1000) break;

    const c = new AbortController();
    const t = setTimeout(() => c.abort(), Math.min(timeoutMs, left));
    try {
      const r = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature, max_tokens: maxTokens }),
        signal: c.signal
      });
      const raw = await r.text();
      let d = null;
      try { d = JSON.parse(raw); } catch {}
      const text = clean(d?.choices?.[0]?.message?.content);
      if (r.ok && text) {
        lastGood = model;
        return { ok: true, text, model, ms: Date.now() - started, errors };
      }
      status = r.status;
      errors.push(`${model}: ${r.status} ${raw.slice(0, 80)}`);
    } catch (err) {
      status = err.name === "AbortError" ? 504 : 503;
      errors.push(`${model}: ${err.name === "AbortError" ? "timeout" : String(err.message || err).slice(0, 60)}`);
    } finally {
      clearTimeout(t);
    }
  }

  return { ok: false, text: null, model: null, status, ms: Date.now() - started, errors };
}
