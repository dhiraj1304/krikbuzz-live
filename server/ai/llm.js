// One small client for any OpenAI-compatible provider. Models are tried in
// order; a failing one is rested. Callers always have a non-AI fallback.
// Gemini lists two models because a busy one answers 503 "high demand", and
// each model has its own free allowance.
const PRESETS = [
  { key: 'GEMINI', url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite,gemini-3.1-flash-lite', extra: { reasoning_effort: 'minimal' } },
  { key: 'GROQ', url: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', extra: { reasoning_effort: 'low' } },
  { key: 'OPENROUTER', url: 'https://openrouter.ai/api/v1', model: 'openrouter/free', extra: {} },
  { key: 'LLM', url: null, model: null, extra: {} }, // any other: LLM_BASE_URL, LLM_API_KEY, LLM_MODEL
];

export function providersFromEnv(env = process.env) {
  return PRESETS.flatMap((p) => (env[`${p.key}_MODEL`] || p.model || '').split(',').map((model) => ({
    name: p.key.toLowerCase(),
    apiKey: env[`${p.key}_API_KEY`]?.trim(),
    url: env[`${p.key}_BASE_URL`] || p.url,
    model: model.trim(),
    extra: p.extra,
  }))).filter((p) => p.apiKey && p.url && p.model);
}

export class AIUnavailable extends Error {}

/** How long to leave a model alone after a failure. */
function restFor({ status, retryAfter = 0 }, failures) {
  if (status === 401 || status === 403) return 600_000; // wrong key: retrying will not help
  if (status === 429) return Math.min(Math.max(retryAfter * 1000, 30_000 * failures), 900_000); // over the limit
  if (status >= 500) return Math.min(20_000 * 2 ** (failures - 1), 300_000); // overloaded: 20 s, 40 s, 80 s ...
  return failures > 2 ? 15_000 : 0;
}

/** Models sometimes wrap JSON in prose or code fences. */
export function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('no JSON in reply');
  return JSON.parse(text.slice(start, end + 1));
}

// Commentary is constant background work, so it may use only part of the daily
// allowance. Questions and moderation, which a fan is waiting on, get the rest.
const SHARE = { commentary: 0.65, summary: 0.75, moderation: 1, ask: 1 };

export function createLLM({ db, providers, dailyLimit, log = console }) {
  const state = providers.map((p) => ({ ...p, restUntil: 0, failures: 0, plain: false }));
  const today = () => new Date().toISOString().slice(0, 10);
  let usage = { day: today(), total: 0 };

  const rollDay = () => { if (usage.day !== today()) usage = { day: today(), total: 0 }; };

  function count(purpose) {
    rollDay();
    usage.total += 1;
    db.AiUsage.updateOne({ _id: usage.day }, { $inc: { calls: 1, [`byPurpose.${purpose}`]: 1 } }, { upsert: true }).catch(() => {});
  }

  async function call(p, { system, user, maxTokens }, signal) {
    const body = {
      model: p.model, max_tokens: maxTokens, temperature: 0.4,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      ...(p.plain ? {} : { response_format: { type: 'json_object' }, ...p.extra }),
    };
    const res = await fetch(`${p.url.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const detail = (await res.text()).replace(/\s+/g, ' ').slice(0, 160);
      throw Object.assign(new Error(`${p.model} ${res.status}: ${detail}`), { status: res.status, retryAfter: Number(res.headers.get('retry-after')) || 0 });
    }
    return parseJson((await res.json()).choices?.[0]?.message?.content ?? '');
  }

  return {
    get enabled() { return state.length > 0; },
    available(purpose = 'ask') {
      rollDay();
      return usage.total < dailyLimit * state.length * SHARE[purpose] && state.some((p) => p.restUntil <= Date.now());
    },
    status() {
      rollDay();
      return { enabled: state.length > 0, providers: state.map((p) => ({ name: p.name, model: p.model, resting: p.restUntil > Date.now() })), callsToday: usage.total, dailyLimit: dailyLimit * state.length };
    },
    async load() {
      usage.total = (await db.AiUsage.findById(usage.day).lean())?.calls ?? 0;
    },
    async json({ purpose, system, user, timeoutMs = 8000, maxTokens = 1024 }) {
      if (!this.available(purpose)) throw new AIUnavailable('AI is not available right now');
      let last;
      for (const p of state) {
        if (p.restUntil > Date.now()) continue;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const reply = await call(p, { system, user, maxTokens }, AbortSignal.timeout(timeoutMs));
            count(purpose);
            p.failures = 0;
            return reply;
          } catch (err) {
            last = err;
            if (!err.status) count(purpose); // timed out or unreadable: it may still have used the allowance
            if (err.status === 400 && !p.plain) { p.plain = true; continue; } // provider rejected an optional field
            break;
          }
        }
        p.failures += 1;
        p.restUntil = Date.now() + restFor(last, p.failures);
        log.warn('[ai]', last.message);
      }
      throw new AIUnavailable(last?.message ?? 'no provider');
    },
  };
}
