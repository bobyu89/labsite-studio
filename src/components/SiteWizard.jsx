// 建立網站精靈: a new lab's site in five steps, the AI planning alongside —
//   1 認識研究室  answers about the lab (the prompt the AI works from), which
//                 also become the lab profile (研究室檔案, labProfile.js)
//   2 網站結構    the lab in one sentence, which pages, what each will do
//   3 風格        one of the style packs (stylePacks.js), the AI's pick first;
//                 other colours on request
//   4 內容初稿    every sentence of the template rewritten for this lab
//   5 建立        the site is made, opened, and the tour takes over
// A live preview of the home page follows every choice.
import React, { useEffect, useMemo, useState } from "react";
import { Button } from "@radix-ui/themes";
import { Sparkle, ArrowLeft, ArrowRight, Check } from "@phosphor-icons/react";
import { previewHtml } from "../site/wizardPreview.js";
import { STYLE_PACKS, packById, packTheme } from "../site/stylePacks.js";
import { profileFromWizard } from "../site/labProfile.js";

const STEPS = ["認識研究室", "網站結構", "風格", "內容初稿", "建立"];
const AUDIENCE = ["想來念研究所的學生", "合作的醫院與學者", "一般民眾與病人", "評鑑與計畫審查"];
const TONES = ["正式、學術，每段一個主張", "親切、口語，用「我們」", "溫柔、安靜，短句", "精確、量化，寫出數字"];
const PAGE_NAMES = { index: "首頁", research: "研究方向", members: "團隊成員", publications: "論文發表", contact: "加入與聯絡" };
const SLOT_LABELS = [
  ["lede", "首頁一句話介紹"],
  ["about_lead", "關於我們：開頭"],
  ["about_1", "關於我們：第一段"],
  ["about_2", "關於我們：第二段"],
  ["research_summary", "研究方向（一行）"],
  ["research_lede", "研究方向頁的介紹"],
  ["join_summary", "招生一句話"],
];

const slugify = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/\(mock\)\s*/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

// 草稿: what has been filled in is kept in this browser, so closing the
// wizard (or losing the connection) does not lose it; the next time it opens
// where it was left. Cleared once the site is built.
const BLANK = { name: "", nameEn: "", pi: "", dept: "", email: "", phone: "", about: "", topics: "", audience: [AUDIENCE[0]], mood: "", tone: "", mustUse: "", avoid: "" };
const draftKey = (email) => "labsite.wizard.draft.v1:" + String(email || "").toLowerCase();
function readDraft(email) {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(email)) || "null");
    return d && d.v === 1 && d.a ? d : null;
  } catch {
    return null;
  }
}
const dropDraft = (email) => {
  try {
    localStorage.removeItem(draftKey(email));
  } catch {
    /* private window */
  }
};

export default function SiteWizard({ p, open, onClose, startPack = null }) {
  const email = p.cloud?.me?.email;
  const [draft] = useState(() => readDraft(email));
  const [resumed, setResumed] = useState(() => !!draft);
  const [step, setStep] = useState(draft?.step || 0);
  const [a, setA] = useState(draft ? { ...BLANK, ...draft.a } : BLANK);
  const [pack, setPack] = useState(() => (draft?.pack ? packById(draft.pack) || null : null));
  const [oneLine, setOneLine] = useState(draft?.oneLine || "");
  const [plan, setPlan] = useState(draft?.plan || null);
  const [keep, setKeep] = useState(draft?.keep || {});
  const [skin, setSkin] = useState(draft?.skin || "guide");
  const [themes, setThemes] = useState(draft?.themes || null);
  const [theme, setTheme] = useState(draft?.theme || null);
  const [fill, setFill] = useState(draft?.fill || {});
  const [slug, setSlug] = useState(draft?.slug || "");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [bundle, setBundle] = useState(null);
  const [skins, setSkins] = useState([]);
  const [lang, setLang] = useState("zh");
  // 設計展示廊: the design the teacher picked there before starting the wizard.
  const [pinnedId, setPinnedId] = useState(null);
  useEffect(() => {
    const x = open && startPack ? packById(startPack) : null;
    if (!x) return;
    setPinnedId(x.id);
    setPack(x);
    setSkin(x.skin);
    setTheme(null);
  }, [open, startPack]);
  // Keep the draft as it changes (only once something has been written).
  useEffect(() => {
    if (!a.name.trim() && !a.about.trim()) return;
    try {
      localStorage.setItem(draftKey(email), JSON.stringify({ v: 1, at: Date.now(), step, a, pack: pack?.id || null, oneLine, plan, keep, skin, themes, theme, fill, slug }));
    } catch {
      /* full or private: the wizard still works, just without a draft */
    }
  }, [email, step, a, pack, oneLine, plan, keep, skin, themes, theme, fill, slug]);
  const startOver = () => {
    dropDraft(email);
    setResumed(false);
    setStep(0);
    setA(BLANK);
    setPack(null);
    setOneLine("");
    setPlan(null);
    setKeep({});
    setSkin("guide");
    setThemes(null);
    setTheme(null);
    setFill({});
    setSlug("");
    setError(null);
  };

  useEffect(() => {
    if (!open || bundle) return;
    fetch("/templates/basic.json")
      .then((r) => r.json())
      .then((b) => {
        setBundle(b);
        setSkins(b.skins || []);
      })
      .catch(() => setError("讀不到網站模板。"));
  }, [open]);

  const set = (k) => (e) => setA((x) => ({ ...x, [k]: e.target.value }));
  const run = async (label, fn) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const askPlan = () =>
    run("AI 正在規劃網站結構、風格和內容…", async () => {
      const r = await p.cloudCalls.wizardPlan(a);
      setPlan(r);
      setKeep(Object.fromEntries(r.pages.map((x) => [x.page, x.keep])));
      // A design picked in 設計展示廊 stays; the AI's own choice is still shown as its recommendation.
      const mine = packById(pinnedId);
      setSkin(mine ? mine.skin : r.skin);
      setPack(mine || packById(r.pack) || null);
      setOneLine(r.one_line || "");
      setFill(r.fill);
      setSlug((s) => s || slugify(a.nameEn || r.name_en));
      setThemes(null);
      setTheme(null);
      setStep(1);
    });
  const askThemes = () =>
    run("AI 正在配色…", async () => {
      const r = await p.cloudCalls.wizardThemes(a.mood.trim() || plan?.style_words || "溫和、專業、可信賴");
      setThemes(r.themes);
    });
  const look = theme ? { vars: theme.vars, fontUrl: theme.fontUrl } : pack ? packTheme(pack) : null;
  const profile = () => profileFromWizard({ ...a, oneLine, pack: pack?.id, tone: a.tone || pack?.tone || "", avoid: a.avoid || "" });
  const choosePack = (x) => {
    setPinnedId(null);
    setPack(x);
    setSkin(x.skin);
    setTheme(null);
  };
  const create = () =>
    run("正在建立網站…", async () => {
      const drop = Object.entries(keep)
        .filter(([, v]) => !v)
        .map(([k]) => k + ".html");
      const r = await p.cloudCalls.importSite({
        template: "basic",
        skin: skin || undefined,
        slug: slug.trim(),
        name: a.name.trim(),
        wizard: {
          fill,
          drop,
          theme: look ? { vars: look.vars, fontUrl: look.fontUrl } : null,
          fields: { nameEn: a.nameEn || plan?.name_en, pi: a.pi, dept: a.dept, email: a.email, phone: a.phone },
          profile: profile(),
        },
      });
      dropDraft(email);
      // The editor opens 從我的資料帶入 next (Project.jsx), so the new site fills up with the lab's own material.
      try {
        sessionStorage.setItem("labsite.afterWizard", r.site.id);
      } catch {
        /* the editor then opens as usual */
      }
      await p.refreshCloud();
      onClose();
      p.notify?.(`已建立「${r.site.name}」。接下來把你的資料帶進來，看過後按「發布」。`);
      p.openCloud(r.site);
    });

  const wizard = useMemo(
    () => ({
      fill,
      drop: Object.entries(keep)
        .filter(([, v]) => !v)
        .map(([k]) => k + ".html"),
      theme: look ? { vars: look.vars, fontUrl: look.fontUrl } : null,
      fields: { nameEn: a.nameEn || plan?.name_en },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fill, keep, theme, pack, a.nameEn, plan],
  );
  const preview = useMemo(() => (bundle && step > 0 ? previewHtml(bundle, { page: lang === "en" ? "en/index.html" : "index.html", skin, name: a.name, wizard }) : null), [bundle, step, skin, a.name, wizard, lang]);

  if (!open) return null;
  const setFillValue = (key, l) => (e) => setFill((f) => ({ ...f, [key]: { ...(f[key] || {}), [l]: e.target.value } }));
  return (
    <div className="wizard" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
      <div className={"wizard-card" + (resumed ? " with-note" : "")}>
        <header className="wizard-head">
          <div>
            <p className="wizard-kicker">建立研究室網站</p>
            <h2 id="wizard-title">{STEPS[step]}</h2>
          </div>
          <ol className="wizard-rail" aria-label="步驟">
            {STEPS.map((s, i) => (
              <li key={s} className={i === step ? "now" : i < step ? "done" : ""}>
                <span>{i < step ? <Check size={12} weight="bold" /> : i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          <button type="button" className="text-link muted" onClick={onClose} title="已填的內容會留在這台電腦，下次打開接著填">
            先離開
          </button>
        </header>
        {resumed && (
          <div className="message wizard-resumed" role="status">
            <span>已接續你上次填的內容（第 {step + 1} 步）。</span>
            <button type="button" className="text-link" onClick={startOver}>
              清空，重新開始
            </button>
            <button type="button" className="icon-link" aria-label="關閉提示" onClick={() => setResumed(false)}>
              ×
            </button>
          </div>
        )}
        <div className={"wizard-body" + (step > 0 ? " with-preview" : "")}>
          <div key={step} className="wizard-main">
            {step === 0 && (
              <div className="wizard-form">
                <p className="wizard-hint">先告訴 AI 這個研究室是誰、在做什麼、網站要給誰看。寫得越具體，規劃和文字越貼近你；沒寫到的事 AI 不會自己編。</p>
                {pinnedId && pack && (
                  <p className="small-note wizard-pinned" role="status">
                    你在展示廊選了「{pack.name}」，精靈會用這套設計；到「風格」那一步還可以換。
                  </p>
                )}
                <div className="wizard-row">
                  <label className="field">
                    <span>研究室中文名稱 *</span>
                    <input value={a.name} onChange={set("name")} placeholder="例如：護理創新研究室" />
                  </label>
                  <label className="field">
                    <span>英文名稱（可留白，AI 會建議）</span>
                    <input value={a.nameEn} onChange={set("nameEn")} />
                  </label>
                </div>
                <div className="wizard-row">
                  <label className="field">
                    <span>主持人與職稱</span>
                    <input value={a.pi} onChange={set("pi")} placeholder="例如：王小明 副教授" />
                  </label>
                  <label className="field">
                    <span>系所</span>
                    <input value={a.dept} onChange={set("dept")} placeholder="例如：○○大學護理學系" />
                  </label>
                </div>
                <div className="wizard-row">
                  <label className="field">
                    <span>聯絡 Email</span>
                    <input type="email" value={a.email} onChange={set("email")} />
                  </label>
                  <label className="field">
                    <span>電話</span>
                    <input value={a.phone} onChange={set("phone")} />
                  </label>
                </div>
                <label className="field">
                  <span>用幾句話介紹研究室在做什麼 *</span>
                  <textarea rows={4} value={a.about} onChange={set("about")} placeholder="例如：我們研究高齡者的認知訓練與照顧者支持，常和醫院神經內科、社區據點合作，也在發展 AI 輔助的衛教工具。" />
                </label>
                <label className="field">
                  <span>研究主題（每行一個，2～5 個）</span>
                  <textarea rows={3} value={a.topics} onChange={set("topics")} placeholder={"失智症照護\n認知訓練\n數位健康"} />
                </label>
                <fieldset className="wizard-checks">
                  <legend>網站主要給誰看</legend>
                  {AUDIENCE.map((x) => (
                    <label key={x}>
                      <input
                        type="checkbox"
                        checked={a.audience.includes(x)}
                        onChange={(e) => setA((v) => ({ ...v, audience: e.target.checked ? [...v.audience, x] : v.audience.filter((y) => y !== x) }))}
                      />
                      {x}
                    </label>
                  ))}
                </fieldset>
                <label className="field">
                  <span>想給人的印象（選填）</span>
                  <input value={a.mood} onChange={set("mood")} placeholder="例如：溫暖、可信賴，有一點科技感" />
                </label>
                <fieldset className="wizard-checks wizard-tones">
                  <legend>網站的文字語氣</legend>
                  {TONES.map((x) => (
                    <label key={x}>
                      <input type="radio" name="wizard-tone" checked={a.tone === x} onChange={() => setA((v) => ({ ...v, tone: x }))} />
                      {x}
                    </label>
                  ))}
                  <label>
                    <input type="radio" name="wizard-tone" checked={!a.tone} onChange={() => setA((v) => ({ ...v, tone: "" }))} />
                    照風格包
                  </label>
                </fieldset>
                <details className="wizard-more">
                  <summary>用詞（選填）：一定要用的詞、不要出現的東西</summary>
                  <label className="field">
                    <span>一定要用的詞</span>
                    <input value={a.mustUse} onChange={set("mustUse")} placeholder="例如：家庭照顧者（不用「看護」）" />
                  </label>
                  <label className="field">
                    <span>不要出現</span>
                    <input value={a.avoid} onChange={set("avoid")} placeholder="例如：病人正臉照片、驚嘆號" />
                  </label>
                </details>
                <p className="small-note">這些回答會存成「研究室檔案」，之後 AI 幫忙寫字時都會照著寫，建立後也可以再改。</p>
              </div>
            )}

            {step === 1 && plan && (
              <div className="wizard-structure">
                <label className="field wizard-oneline">
                  <span>研究室的一句話（存進研究室檔案）</span>
                  <input value={oneLine} maxLength={120} onChange={(e) => setOneLine(e.target.value)} />
                  <small className="small-note">照「我們研究［誰］的［什麼問題］，用［什麼方法］，讓［什麼改變］」寫，訪客最先讀到的就是這種句子。</small>
                </label>
                <p className="wizard-hint">AI 依你的介紹排出網站的頁面。每一頁都有中文和英文版；「研究方向」和「論文發表」可以先不放，之後再加。</p>
                <ul className="wizard-pages">
                  {plan.pages.map((x) => {
                    const optional = x.page === "research" || x.page === "publications";
                    return (
                      <li key={x.page} className={keep[x.page] ? "" : "off"}>
                        <label>
                          <input type="checkbox" checked={!!keep[x.page]} disabled={!optional} onChange={(e) => setKeep((k) => ({ ...k, [x.page]: e.target.checked }))} />
                          <strong>{PAGE_NAMES[x.page]}</strong>
                          {!optional && <span className="muted">（一定要有）</span>}
                        </label>
                        <p>{x.purpose}</p>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {step === 2 && (
              <div className="wizard-style">
                <p className="wizard-hint">
                  挑一個風格包：版型、配色、字體和文字語氣一次決定，之後都還能再調。
                  {pack && plan?.pack && (
                    <>
                      {" "}
                      <strong>AI 推薦「{packById(plan.pack)?.name}」</strong>：{plan.pack_reason}
                    </>
                  )}
                </p>
                <div className="wizard-packs">
                  {STYLE_PACKS.map((x) => (
                    <button key={x.id} type="button" className={"wizard-pack" + (pack?.id === x.id && !theme ? " on" : pack?.id === x.id ? " on custom" : "")} onClick={() => choosePack(x)} aria-pressed={pack?.id === x.id}>
                      <span className="wizard-swatches">
                        {["--zone-research", "--zone-team", "--zone-publications", "--zone-join", "--mark"].map((k) => (
                          <i key={k} style={{ background: x.vars[k] }} />
                        ))}
                      </span>
                      <strong>
                        {x.name}
                        {plan?.pack === x.id && <span className="wizard-badge">AI 推薦</span>}
                      </strong>
                      <span className="wizard-pack-fits">{x.fits}</span>
                      <span>{x.tagline}</span>
                    </button>
                  ))}
                </div>
                <details className="wizard-colors">
                  <summary>想要別的顏色？</summary>
                  <div className="wizard-colors-head">
                    <span className="muted">保留「{pack?.name || skins.find((k) => k.id === skin)?.name}」的版型，依「{a.mood.trim() || plan?.style_words}」配色</span>
                    <Button size="1" variant="soft" color="orange" disabled={!!busy} onClick={askThemes}>
                      <Sparkle size={14} /> {themes ? "再配三組" : "請 AI 配三組顏色"}
                    </Button>
                  </div>
                  <div className="wizard-themes">
                    <button type="button" className={"wizard-theme" + (!theme ? " on" : "")} onClick={() => setTheme(null)}>
                      <span className="wizard-swatches muted">風格包的顏色</span>
                    </button>
                    {(themes || []).map((t) => (
                      <button key={t.name} type="button" className={"wizard-theme" + (theme === t ? " on" : "")} onClick={() => setTheme(t)} title={t.rationale}>
                        <span className="wizard-swatches">
                          {["--zone-research", "--zone-team", "--zone-publications", "--zone-join"].map((k) => (
                            <i key={k} style={{ background: t.vars?.[k] }} />
                          ))}
                        </span>
                        <span>{t.name}</span>
                      </button>
                    ))}
                  </div>
                </details>
              </div>
            )}

            {step === 3 && (
              <div className="wizard-content">
                <p className="wizard-hint">AI 依你的介紹寫好了中英文初稿，右邊預覽會跟著變。可以直接改；之後在編輯畫面也都能再改。</p>
                {SLOT_LABELS.map(([key, label]) => (
                  <div key={key} className="wizard-pair">
                    <span>{label}</span>
                    <textarea rows={2} value={fill[key]?.zh || ""} onChange={setFillValue(key, "zh")} />
                    <textarea rows={2} lang="en" value={fill[key]?.en || ""} onChange={setFillValue(key, "en")} />
                  </div>
                ))}
                {[1, 2, 3].map((i) => (
                  <div key={i} className="wizard-pair">
                    <span>研究主題 {i}</span>
                    <input value={fill[`area${i}_title`]?.zh || ""} onChange={setFillValue(`area${i}_title`, "zh")} />
                    <input lang="en" value={fill[`area${i}_title`]?.en || ""} onChange={setFillValue(`area${i}_title`, "en")} />
                    <textarea rows={2} value={fill[`area${i}_desc`]?.zh || ""} onChange={setFillValue(`area${i}_desc`, "zh")} />
                    <textarea rows={2} lang="en" value={fill[`area${i}_desc`]?.en || ""} onChange={setFillValue(`area${i}_desc`, "en")} />
                  </div>
                ))}
              </div>
            )}

            {step === 4 && (
              <div className="wizard-done">
                <p className="wizard-hint">確認後就會建立網站並打開編輯畫面，接著會有新手步驟帶你換照片、放論文、改成員。建立後要按「發布」，大家才看得到。</p>
                <dl className="wizard-summary">
                  <dt>研究室</dt>
                  <dd>
                    {a.name}
                    {(a.nameEn || plan?.name_en) && ` · ${a.nameEn || plan?.name_en}`}
                  </dd>
                  <dt>頁面</dt>
                  <dd>{Object.entries(keep).filter(([, v]) => v).map(([k]) => PAGE_NAMES[k]).join("、")}（中英文）</dd>
                  <dt>風格包</dt>
                  <dd>
                    {pack ? pack.name : "（沒有）"}（版型：{skins.find((s) => s.id === skin)?.name || skin}）
                  </dd>
                  <dt>配色</dt>
                  <dd>{theme ? theme.name : pack ? "風格包的顏色" : "版型原本的顏色"}</dd>
                  <dt>一句話</dt>
                  <dd>{oneLine || "（沒有）"}</dd>
                </dl>
                <label className="field">
                  <span>網址代稱（英文小寫、數字、連字號）</span>
                  <input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="例如 nursing-innovation-lab" />
                </label>
              </div>
            )}

            {error && <p className="small-note error-text">{error}</p>}
            {busy && (
              <p className="wizard-busy" role="status">
                <Sparkle size={16} /> {busy}
              </p>
            )}
            <div className="wizard-nav">
              {step > 0 && (
                <Button variant="soft" color="gray" disabled={!!busy} onClick={() => setStep(step - 1)}>
                  <ArrowLeft size={16} /> 上一步
                </Button>
              )}
              <span />
              {step === 0 && (
                <Button size="3" color="orange" disabled={!!busy || !a.name.trim() || a.about.trim().length < 10 || !p.cloud?.me?.ai} onClick={askPlan}>
                  <Sparkle size={18} /> {plan ? "請 AI 重新規劃" : "請 AI 開始規劃"}
                </Button>
              )}
              {step === 0 && plan && (
                <Button size="3" variant="soft" disabled={!!busy} onClick={() => setStep(1)}>
                  用上次的規劃 <ArrowRight size={16} />
                </Button>
              )}
              {step > 0 && step < 4 && (
                <Button size="3" disabled={!!busy} onClick={() => setStep(step + 1)}>
                  下一步 <ArrowRight size={16} />
                </Button>
              )}
              {step === 4 && (
                <Button size="3" color="orange" disabled={!!busy || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug.trim())} onClick={create}>
                  <Check size={18} /> 建立網站
                </Button>
              )}
            </div>
            {step === 0 && !p.cloud?.me?.ai && (
              <p className="small-note warn-note">
                {p.cloud?.me?.admin
                  ? "需要先在「平台設定」放入 AI 金鑰，才能使用精靈；也可以改用下面的「直接用模板建立」。"
                  : "平台的 AI 功能還沒開啟，請聯絡管理者。"}
              </p>
            )}
          </div>
          {step > 0 && (
            <aside className="wizard-preview" aria-label="首頁預覽">
              <div className="wizard-preview-head">
                <span>預覽：{lang === "en" ? "英文首頁" : "首頁"}</span>
                <button type="button" className="text-link" onClick={() => setLang(lang === "en" ? "zh" : "en")}>
                  看{lang === "en" ? "中文" : "英文"}
                </button>
              </div>
              {preview ? <iframe title="首頁預覽" sandbox="allow-scripts" srcDoc={preview} /> : <p className="small-note">正在準備預覽…</p>}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
