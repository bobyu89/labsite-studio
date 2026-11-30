// Other model providers for the AI 助手: OpenAI (GPT) and Google (Gemini),
// called over plain HTTPS. Both are asked for one JSON object; the answer is
// checked and cleaned by the same code as Claude's (ai.js).
//
// Keys are stored write-only, like the Claude key: settings ai_key_openai / ai_key_google.
import { RepoError, getSettings, setSetting } from "./repo.js";

const KEY_NAMES = { openai: "ai_key_openai", google: "ai_key_google" };
const NAMES = { openai: "OpenAI", google: "Google" };
const OPENAI = "https://api.openai.com/v1";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";

export async function providerKeys(env) {
  const rows = await getSettings(env, Object.values(KEY_NAMES));
  return {
    openai: env.OPENAI_API_KEY || rows.ai_key_openai || "",
    google: env.GEMINI_API_KEY || rows.ai_key_google || "",
  };
}

export async function providerView(env) {
  const keys = await providerKeys(env);
  const view = (p, fromEnv) => ({ set: !!keys[p], last4: keys[p] ? keys[p].slice(-4) : null, source: fromEnv ? "env" : keys[p] ? "settings" : null });
  return { openai: view("openai", !!env.OPENAI_API_KEY), google: view("google", !!env.GEMINI_API_KEY) };
}

// checkOnly: validate the format without storing (the key is tested before it is saved).
export async function saveProviderKey(env, provider, key, actor, now = Date.now(), checkOnly = false) {
  if (!KEY_NAMES[provider]) throw new RepoError(400, "不認得這個 AI 公司。");
  if (!checkOnly && (key === null || key === "")) return setSetting(env, KEY_NAMES[provider], null);
  const k = String(key || "").trim();
  if (!/^[A-Za-z0-9_\-.]{20,200}$/.test(k)) throw new RepoError(400, `${NAMES[provider]} 的金鑰格式不正確，請整串貼上，前後不要有空白。`);
  if (!checkOnly) await setSetting(env, KEY_NAMES[provider], k, actor, now);
}

async function send(fetchImpl, url, init, provider) {
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch {
    throw new RepoError(502, `連不上 ${NAMES[provider]}，請稍後再試。`);
  }
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* keep null */
  }
  if (res.status === 401 || res.status === 403) throw new RepoError(500, `${NAMES[provider]} 的金鑰無效或沒有權限，請聯絡管理者。`);
  if (res.status === 429) throw new RepoError(429, `${NAMES[provider]} 現在太忙或額度用完了，請稍後再試，或換一個模型。`);
  if (res.status === 404) throw new RepoError(502, `${NAMES[provider]} 找不到這個模型，請管理者在平台設定檢查。`);
  if (!res.ok) throw new RepoError(502, `${NAMES[provider]} 回應錯誤（${res.status}）：${String(data?.error?.message || "").slice(0, 160)}`);
  return data;
}

// The models a key can use, for the admin to pick from: [{ id, name }].
export async function listProviderModels(provider, key, fetchImpl) {
  if (!key) throw new RepoError(400, `還沒有放入 ${NAMES[provider] || ""} 的金鑰。`);
  if (provider === "openai") {
    const data = await send(fetchImpl, OPENAI + "/models", { headers: { Authorization: "Bearer " + key } }, provider);
    return (data?.data || [])
      .map((m) => String(m.id || ""))
      .filter((id) => /^(gpt|o\d|chatgpt)/i.test(id) && !/(audio|realtime|transcribe|tts|image|search|embedding|moderation|instruct)/i.test(id))
      .sort()
      .map((id) => ({ id, name: id }));
  }
  if (provider === "google") {
    const data = await send(fetchImpl, GEMINI + "/models?pageSize=200", { headers: { "x-goog-api-key": key } }, provider);
    return (data?.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /gemini/i.test(m.name || ""))
      .map((m) => ({ id: String(m.name).replace(/^models\//, ""), name: String(m.displayName || m.name).slice(0, 60) }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  throw new RepoError(400, "不認得這個 AI 公司。");
}

// One answer as a JSON string. messages: [{ role: "user"|"assistant", content }].
export async function providerJson(provider, { key, model, system, messages, schema }, fetchImpl) {
  if (!key) throw new RepoError(503, `${NAMES[provider] || "這家"} 的金鑰還沒設定，請換一個模型，或請管理者在平台設定放入金鑰。`);
  const rule = `\n\nReply with exactly one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(schema)}`;
  if (provider === "openai") {
    const data = await send(
      fetchImpl,
      OPENAI + "/chat/completions",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          max_completion_tokens: 16000,
          response_format: { type: "json_object" },
          messages: [{ role: "system", content: system + rule }, ...messages],
        }),
      },
      provider,
    );
    const choice = data?.choices?.[0];
    if (choice?.message?.refusal) throw new RepoError(422, "助手無法處理這個要求，請換個說法。");
    if (choice?.finish_reason === "length") throw new RepoError(502, "要改的內容太多，助手沒寫完。請一次改一個區塊。");
    return String(choice?.message?.content || "");
  }
  if (provider === "google") {
    const data = await send(
      fetchImpl,
      `${GEMINI}/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system + rule }] },
          contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: 16000 },
        }),
      },
      provider,
    );
    if (data?.promptFeedback?.blockReason) throw new RepoError(422, "助手無法處理這個要求，請換個說法。");
    const cand = data?.candidates?.[0];
    if (cand?.finishReason === "SAFETY" || cand?.finishReason === "PROHIBITED_CONTENT") throw new RepoError(422, "助手無法處理這個要求，請換個說法。");
    if (cand?.finishReason === "MAX_TOKENS") throw new RepoError(502, "要改的內容太多，助手沒寫完。請一次改一個區塊。");
    return (cand?.content?.parts || []).map((p) => p.text || "").join("");
  }
  throw new RepoError(400, "不認得這個 AI 公司。");
}
