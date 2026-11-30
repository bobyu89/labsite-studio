// 平台設定 › AI 助手的模型: which models teachers may pick (by name), the
// default, 自動, and the keys for other companies (OpenAI's GPT, Google's
// Gemini) with the models added from them. Keys are write-only, like the
// Claude key: after saving, only the last four characters come back.
import React, { useState } from "react";
import { Button } from "@radix-ui/themes";
import { Trash } from "@phosphor-icons/react";
import { modelCatalog, perCallTwd, modelName, AUTO, PROVIDERS, EXTRA_PROVIDERS, TIER_NAMES, customKey } from "../site/aiModels.js";

const PROVIDER_NOTE = {
  openai: "老師的要求和網頁文字會送到 OpenAI。請確認符合學校的資料規定。",
  google: "請用有綁定帳單的付費金鑰：免費方案送出的內容可能被 Google 用來改進產品。",
};

export default function ModelSettings({ p, view, show }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [keys, setKeys] = useState({ openai: "", google: "" });
  const [lists, setLists] = useState({});
  const [adding, setAdding] = useState({});
  const models = view.models;
  const catalog = modelCatalog(models);
  const real = models.allowed.filter((k) => k !== AUTO);

  const run = async (work, done) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
      if (done) setNote({ ok: true, text: done });
    } catch (e) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const save = (next, done = "已更新 AI 助手可以用的模型。") =>
    run(async () => {
      show(await p.cloudCalls.saveAiSettings({ models: { ...models, ...next } }));
      p.refreshCloud();
    }, done);
  const toggle = (k, on) => {
    const allowed = on ? [...models.allowed, k] : models.allowed.filter((x) => x !== k);
    save({ allowed, default: models.default === k && !on ? allowed.find((x) => x !== AUTO) || allowed[0] : models.default });
  };
  const saveKey = (provider) =>
    run(async () => {
      const r = await p.cloudCalls.saveProviderKey(provider, keys[provider].trim());
      show(r.view);
      setKeys((x) => ({ ...x, [provider]: "" }));
      setLists((x) => ({ ...x, [provider]: r.models }));
      setAdding((x) => ({ ...x, [provider]: { id: r.models[0]?.id || "", name: r.models[0]?.name || "", tier: 2 } }));
      p.refreshCloud();
    }, `已儲存 ${PROVIDERS[provider].name} 的金鑰，連線正常。下面可以加入模型。`);
  const removeKey = (provider) =>
    run(async () => {
      show(await p.cloudCalls.removeProviderKey(provider));
      p.refreshCloud();
    }, `已移除 ${PROVIDERS[provider].name} 的金鑰；它的模型老師暫時看不到。`);
  const loadList = (provider) =>
    run(async () => {
      const r = await p.cloudCalls.providerModels(provider);
      setLists((x) => ({ ...x, [provider]: r.models }));
      setAdding((x) => ({ ...x, [provider]: { id: r.models[0]?.id || "", name: r.models[0]?.name || "", tier: 2 } }));
    });
  const addModel = (provider) => {
    const a = adding[provider];
    if (!a?.id) return;
    const key = customKey(provider, a.id);
    save(
      {
        custom: [...models.custom.filter((c) => customKey(c.provider, c.id) !== key), { provider, id: a.id, name: a.name || a.id, tier: Number(a.tier) || 2 }],
        allowed: models.allowed.includes(key) ? models.allowed : [...models.allowed, key],
      },
      `已加入 ${a.name || a.id}。`,
    );
  };
  const removeModel = (c) => {
    const key = customKey(c.provider, c.id);
    const allowed = models.allowed.filter((x) => x !== key);
    save({ custom: models.custom.filter((x) => customKey(x.provider, x.id) !== key), allowed, default: models.default === key ? allowed.find((x) => x !== AUTO) || allowed[0] : models.default }, `已移除 ${c.name}。`);
  };

  const row = (k, extra) => {
    const m = catalog[k];
    const on = models.allowed.includes(k);
    const noKey = m && m.provider !== "anthropic" && !view.providers?.[m.provider]?.set;
    const last = on && real.length === 1 && k !== AUTO;
    return (
      <div key={k} className="settings-check settings-model">
        <label>
          <input type="checkbox" checked={on} disabled={busy || last || (k === AUTO && real.length < 2 && !on)} onChange={(e) => toggle(k, e.target.checked)} />
          <span>
            <strong>{modelName(k, models)}</strong>
            {m && m.provider !== "anthropic" && <span className="muted">（{PROVIDERS[m.provider].name}・{TIER_NAMES[m.tier]}）</span>}
          </span>
        </label>
        <span className="muted">
          {k === AUTO ? "依要求自動選：錯字、格式用快的模型，翻譯、改寫用強的模型（只在開放的模型裡選）。" : `${m.note}・每次${perCallTwd(k, models)}`}
          {noKey && <strong className="warn-text">　{PROVIDERS[m.provider].name} 的金鑰還沒設定，老師暫時看不到。</strong>}
        </span>
        <label className="settings-default">
          <input type="radio" name="ai-default-model" checked={models.default === k} disabled={busy || !on} onChange={() => save({ default: k })} />
          預設
        </label>
        {extra}
      </div>
    );
  };

  return (
    <>
      <section>
        <h2>AI 助手可以用的模型</h2>
        <p className="small-note">
          老師在 AI 助手裡依模型名稱選，沒選的時候用預設。讀履歷、上網找老師、建立網站精靈等其他 AI 功能固定用 Claude Opus 5.5。
        </p>
        {row(AUTO)}
        {Object.keys(catalog)
          .filter((k) => catalog[k].provider === "anthropic")
          .map((k) => row(k))}
        {models.custom.map((c) =>
          row(
            customKey(c.provider, c.id),
            <button type="button" className="icon-link settings-remove" aria-label={"移除 " + c.name} title="移除這個模型" disabled={busy} onClick={() => removeModel(c)}>
              <Trash size={15} />
            </button>,
          ),
        )}
        {note && (
          <p className={"settings-status " + (note.ok ? "settings-ok" : "error-text")} role="status">
            {note.text}
          </p>
        )}
      </section>
      <section>
        <h2>其他 AI 公司（GPT、Gemini）</h2>
        <p className="small-note">放入金鑰後，可以把它們的模型加進 AI 助手，老師就能依名稱選。金鑰儲存前會先試著讀取模型清單，確認可以用。</p>
        {EXTRA_PROVIDERS.map((provider) => {
          const v = view.providers?.[provider] || {};
          const list = lists[provider];
          const a = adding[provider];
          return (
            <div key={provider} className="provider-card">
              <h3>
                {PROVIDERS[provider].name}（{PROVIDERS[provider].family}）
                <span className={v.set ? "settings-ok" : "muted"}>{v.set ? `已設定，金鑰結尾 …${v.last4}` : "尚未設定"}</span>
              </h3>
              <p className="small-note">{PROVIDER_NOTE[provider]}</p>
              {v.source !== "env" && (
                <div className="invite-row">
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder={v.set ? "貼上新的金鑰來更換" : `貼上 ${PROVIDERS[provider].name} 的 API 金鑰`}
                    value={keys[provider]}
                    onChange={(e) => setKeys((x) => ({ ...x, [provider]: e.target.value }))}
                    aria-label={PROVIDERS[provider].name + " 的 API 金鑰"}
                  />
                  <Button size="2" disabled={busy || keys[provider].trim().length < 20} onClick={() => saveKey(provider)}>
                    測試並儲存
                  </Button>
                  {v.set && (
                    <Button size="2" variant="soft" color="gray" disabled={busy} onClick={() => removeKey(provider)}>
                      移除
                    </Button>
                  )}
                </div>
              )}
              {v.set && !list && (
                <Button size="2" variant="soft" disabled={busy} onClick={() => loadList(provider)}>
                  加入 {PROVIDERS[provider].family} 模型
                </Button>
              )}
              {v.set && list && (
                <div className="provider-add">
                  {list.length === 0 ? (
                    <p className="small-note">這把金鑰讀不到可以用的模型。</p>
                  ) : (
                    <>
                      <label className="field">
                        <span>模型</span>
                        <select
                          value={a?.id || ""}
                          onChange={(e) => {
                            const m = list.find((x) => x.id === e.target.value);
                            setAdding((x) => ({ ...x, [provider]: { ...x[provider], id: e.target.value, name: m?.name || e.target.value } }));
                          }}
                        >
                          <option value="" disabled>
                            選一個模型
                          </option>
                          {list.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name === m.id ? m.id : `${m.name}（${m.id}）`}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>老師看到的名稱</span>
                        <input value={a?.name || ""} maxLength={40} onChange={(e) => setAdding((x) => ({ ...x, [provider]: { ...x[provider], name: e.target.value } }))} />
                      </label>
                      <label className="field">
                        <span>等級（「自動」用來挑模型）</span>
                        <select value={a?.tier || 2} onChange={(e) => setAdding((x) => ({ ...x, [provider]: { ...x[provider], tier: Number(e.target.value) } }))}>
                          {[1, 2, 3].map((t) => (
                            <option key={t} value={t}>
                              {TIER_NAMES[t]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Button size="2" disabled={busy || !a?.id} onClick={() => addModel(provider)}>
                        加入這個模型
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </section>
    </>
  );
}
