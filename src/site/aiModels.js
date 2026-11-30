// AI 助手的模型: the teacher picks which model the assistant uses, by its
// own name — Claude models built in, GPT and Gemini models the admin adds
// once their keys are set — or 自動, which picks one per request.
// The admin decides which may be used and which is the default (平台設定).
// Other AI features (reading a CV, web search, the site wizard) keep
// Claude Opus 5.5: they rely on Claude's tools. Shared by the editor and the server.

export const PROVIDERS = {
  anthropic: { name: "Anthropic", family: "Claude" },
  openai: { name: "OpenAI", family: "GPT" },
  google: { name: "Google", family: "Gemini" },
};
export const EXTRA_PROVIDERS = ["openai", "google"];

// Claude models: tier 1 quick … 4 strongest; usd = one assistant request, estimated.
export const CLAUDE_MODELS = {
  "claude-fable-5-2": {
    name: "Claude Fable 5.2",
    note: "Anthropic 最強的模型，適合整頁改寫、長篇翻譯；比較慢、比較貴",
    usd: 0.24,
    tier: 4,
    fallback: false,
  },
  "claude-opus-5-5": { name: "Claude Opus 5.5", note: "改寫、整段新內容、翻譯都穩定", usd: 0.12, tier: 3, fallback: true },
  "claude-sonnet-5-5": { name: "Claude Sonnet 5.5", note: "日常修改夠用，價錢約 Opus 的一半", usd: 0.06, tier: 2, fallback: true },
  // Claude Haiku 5.5 has no server-side refusal fallback: the request is sent without it.
  "claude-haiku-5-5": { name: "Claude Haiku 5.5", note: "錯字、潤飾、格式這類簡單的事，最快最便宜", usd: 0.003, tier: 1, fallback: false },
};
export const AUTO = "auto";
export const DEFAULT_MODEL = "claude-opus-5-5";
// Names the first version stored (標準／省錢／最省).
const LEGACY = { opus: "claude-opus-5-5", sonnet: "claude-sonnet-5-5", haiku: "claude-haiku-5-5" };
const TIERS = { 1: "快速", 2: "一般", 3: "強" };
export const TIER_NAMES = TIERS;

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
export const customKey = (provider, id) => provider + ":" + id;

// One custom model as stored: { provider, id, name, tier }, or null.
export function cleanCustom(raw) {
  if (!raw || typeof raw !== "object") return null;
  const provider = String(raw.provider || "");
  const id = String(raw.id || "").trim();
  if (!EXTRA_PROVIDERS.includes(provider) || !ID_RE.test(id)) return null;
  const tier = [1, 2, 3].includes(Number(raw.tier)) ? Number(raw.tier) : 2;
  const name = String(raw.name || "").replace(/\s+/g, " ").trim().slice(0, 40) || id;
  return { provider, id, name, tier };
}

// Every model the platform knows, Claude first: key → { key, provider, id, name, note, usd, tier, fallback }.
export function modelCatalog(choice) {
  const out = {};
  for (const [id, m] of Object.entries(CLAUDE_MODELS)) out[id] = { key: id, provider: "anthropic", id, ...m };
  for (const c of choice?.custom || []) {
    const key = customKey(c.provider, c.id);
    out[key] = { key, provider: c.provider, id: c.id, name: c.name, note: `${PROVIDERS[c.provider].name} 的模型（${TIERS[c.tier]}）`, usd: null, tier: c.tier, fallback: false };
  }
  return out;
}

const legacy = (k) => LEGACY[k] || k;

// Anything stored → { allowed: [keys], default: key, custom: [...] }, never empty.
// "auto" may be allowed and may be the default; it needs at least one real model.
export function cleanModelChoice(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const seen = new Set();
  const custom = (Array.isArray(src.custom) ? src.custom : [])
    .map(cleanCustom)
    .filter((c) => c && !seen.has(customKey(c.provider, c.id)) && seen.add(customKey(c.provider, c.id)))
    .slice(0, 12);
  const known = Object.keys(modelCatalog({ custom }));
  const asked = Array.isArray(src.allowed) ? src.allowed.map(legacy) : Object.keys(CLAUDE_MODELS).filter((k) => k !== "claude-fable-5-2");
  let real = known.filter((k) => asked.includes(k));
  if (!real.length) real = [DEFAULT_MODEL];
  const allowed = asked.includes(AUTO) && real.length > 1 ? [AUTO, ...real] : real;
  const want = legacy(src.default);
  const def = allowed.includes(want) ? want : allowed.includes(DEFAULT_MODEL) ? DEFAULT_MODEL : real[0];
  return { allowed, default: def, custom };
}

// 自動: how much a request needs. Light: wording checks and formatting.
// Heavy: translation, rewriting, writing something new, or a long request.
const LIGHT_COMMANDS = new Set(["polish", "typeset", "distill"]);
const HEAVY_COMMANDS = new Set(["delight", "bolder", "quieter"]);
export function needOf({ command, message } = {}) {
  const text = String(message || "");
  if (HEAVY_COMMANDS.has(command)) return 3;
  if (LIGHT_COMMANDS.has(command)) return 1;
  if (text.length > 300 || /翻譯|翻成|英文版|改寫|重寫|寫一段|寫一篇|整段|整頁|新增一段|加一段|規劃|translate|rewrite/i.test(text)) return 3;
  if (/錯字|錯別字|標點|格式|空格|空白|大小寫|全形|半形|日期格式|typo/i.test(text) && text.length <= 80) return 1;
  return 2;
}

// 自動 → the cheapest allowed model strong enough for the request (Claude first
// on a tie, then the default's provider); if none is strong enough, the strongest.
export function autoPick(choice, request = {}) {
  const cat = modelCatalog(choice);
  const real = choice.allowed.filter((k) => k !== AUTO && cat[k]);
  if (!real.length) return DEFAULT_MODEL;
  const need = needOf(request);
  const rank = (k) => [cat[k].provider === "anthropic" ? 0 : 1, choice.allowed.indexOf(k)];
  const byTier = (a, b) => cat[a].tier - cat[b].tier || rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1];
  const enough = real.filter((k) => cat[k].tier >= need).sort(byTier);
  if (enough.length) return enough[0];
  return real.sort(byTier).at(-1);
}

// The model a request may use: the one asked for if allowed, else the default;
// 自動 resolves to a real model for this request.
export function pickModel(asked, choice, request) {
  const k = legacy(asked);
  const chosen = choice.allowed.includes(k) ? k : choice.default;
  return chosen === AUTO ? autoPick(choice, request) : chosen;
}
// What the picker shows as selected (自動 stays 自動).
export const selectedModel = (asked, choice) => {
  const k = legacy(asked);
  return choice.allowed.includes(k) ? k : choice.default;
};

// Rough NT$ per request for the picker (fx: NT$ per US$); null when unknown.
export function perCallTwd(key, choice, fx = 32) {
  if (key === AUTO) return "依要求";
  const m = modelCatalog(choice)[key];
  if (!m || m.usd == null) return `依 ${PROVIDERS[m?.provider]?.name || "原廠"} 計價`;
  const twd = m.usd * fx;
  return twd < 1 ? "不到 NT$1" : "約 NT$" + Math.round(twd);
}
export const modelName = (key, choice) => (key === AUTO ? "自動" : modelCatalog(choice)[key]?.name || key);
