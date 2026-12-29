const BASE  = process.env.OLLAMA_URL          ?? 'http://localhost:11434';
const MODEL = process.env.OLLAMA_MODEL         ?? 'qwen2.5:3b';
const MODEL_VISION = process.env.OLLAMA_VISION_MODEL ?? 'qwen2.5vl:7b';

export async function ollamaChat(messages, { model = MODEL, format, timeout = 30000 } = {}) {
  const ctrl  = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const body = { model, messages, stream: false };
    if (format) body.format = format;
    const res = await fetch(`${BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Ollama error ${res.status}`);
    const d = await res.json();
    return d.message?.content ?? '';
  } finally {
    clearTimeout(timer);
  }
}

// Para modelos de visión — imageBase64 puede ser null para solo texto
export async function ollamaGenerate(prompt, imageBase64 = null, { model = MODEL_VISION, timeout = 60000 } = {}) {
  const ctrl  = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const body = { model, prompt, stream: false };
    if (imageBase64) body.images = [imageBase64];
    const res = await fetch(`${BASE}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Ollama vision error ${res.status}`);
    const d = await res.json();
    return d.response ?? '';
  } finally {
    clearTimeout(timer);
  }
}

export function parseJSON(text) {
  try {
    const clean = text.replace(/```json\n?|```\n?/g, '').trim();
    return JSON.parse(clean);
  } catch {
    return null;
  }
}
