import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@radix-ui/themes";
import { X, ArrowRight, BookOpen, CheckCircle, Eye, GraduationCap, MagnifyingGlass, Plus, WarningCircle } from "@phosphor-icons/react";
import { Modal, Field } from "./ui";
import { pageLabel } from "../site/labels.js";
import { admissionCandidates, admissionIndex, admissionText, endIntake, planAdmissions, PROGRAMS, STATUSES, taipeiDate } from "../site/admissions.js";
import { academicPapers, paperFields, planPaper } from "../site/academicPapers.js";
import { fieldValuesFor } from "../site/cite.js";
import AcademicPreview from "./AcademicPreview";
import AcademicLivePreview from "./AcademicLivePreview";
import IntakeReview from "./IntakeReview";
import "./AcademicCenter.css";

const language = { zh: "中文", en: "英文" };
const place = (path) => pageLabel(path) + (path.startsWith("en/") ? " · EN" : " · 中文");
const countChanges = (updates) => updates.reduce((total, update) => total + update.changes.length, 0);

function Notice({ children }) {
  return <div className="ac-notice"><WarningCircle size={18} /><div>{children}</div></div>;
}

function Locations({ slots }) {
  const groups = new Map();
  for (const slot of slots) {
    const key = slot.path.replace(/^en\//, "");
    if (!groups.has(key)) groups.set(key, { zh: 0, en: 0 });
    groups.get(key)[slot.lang]++;
  }
  return (
    <div className="ac-locations">
      <h4>同步位置 · {slots.length} 處</h4>
      {[...groups].map(([path, counts]) => (
        <div key={path} title={path}><span>{pageLabel(path)}</span>
          <span>{["zh", "en"].filter((k) => counts[k]).map((k) => language[k] + " " + counts[k] + " 處").join(" · ")}</span>
        </div>
      ))}
    </div>
  );
}

function Admissions({ pages, preview, writable, today, onDraft }) {
  const candidates = useMemo(() => admissionCandidates(pages), [pages]);
  const [selected, choose] = useState([]);
  const index = useMemo(() => admissionIndex(pages, today, selected), [pages, today, selected]);
  const [edited, set] = useState({});
  const [focus, follow] = useState(null);
  const values = useMemo(() => ({ ...index.fields, ...edited }), [index, edited]);
  useEffect(() => {
    const dirty = selected.length > 0 || Object.keys(edited).some(key => values[key] !== index.fields[key]);
    onDraft({ slots: index.slots, fields: dirty ? values : null, focus, dirty });
  }, [index, values, edited, focus, selected, onDraft]);
  const change = (key) => (v) => set((s) => ({ ...s, [key]: v }));
  const manual = values.mode === "custom";
  const pastDeadline = !manual && values.deadline && values.deadline < today;
  const issues = index.issues.filter((item) => item.kind !== "expired");
  const known = index.slots.length - selected.length;
  const options = candidates.length > 0 && <details className="ac-options" open={!known || !!selected.length}>
    <summary>選擇其他招生段落 · 已選 {selected.length} / {candidates.length} 處</summary>
    <p>這些純文字段落提到招生或招募。只勾選要使用同一份招生說明的位置，確認後會記住選擇。</p>
    {candidates.map((slot, i) => <label key={i}>
      <input type="checkbox" disabled={!writable} checked={selected.includes(slot)} onChange={(e) => {
        if (e.target.checked) choose([...selected, slot]);
        else choose(selected.filter((s) => s !== slot));
      }} />
      <span><small>{place(slot.path)} · {slot.path}</small>{slot.text}</span>
    </label>)}
  </details>;
  if (!index.slots.length) return (
    <div>
      <h3>選擇要同步的招生說明</h3>
      {options || <p>未找到標示的欄位或含招生字詞的純文字段落。可在原頁逐段修改，或請網站維護者在中英文的純文字段落加上 <code>data-ls-join</code>，再重新開啟網站。</p>}
    </div>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); preview(() => planAdmissions(pages, index, values, today)); }}>
      <div className="ac-grid">
        <div className="ac-main">
          <h3>本期招生</h3>
          <p>統一更新首頁、加入頁與其他頁面的招生摘要。申請資格、聯絡方式及既有報名表維持原樣。</p>
          {options}
          {pastDeadline && <Notice>
            <strong>招生截止日已過（{values.deadline}）</strong>
            <p>可以延後截止日，或將招收中的類別改為「本期已截止」並清除日期。其他類別維持原狀。</p>
            {writable && <button type="button" className="text-link" onClick={() => set(endIntake(values))}>填入本期已截止</button>}
          </Notice>}
          {issues.length > 0 && <Notice>
            <strong>有 {issues.length} 處需要核對</strong>
            <details><summary>查看原頁</summary>{issues.map((item, i) => <p key={i}>{place(item.path)} · {item.reason}</p>)}</details>
          </Notice>}
          {index.languages.length === 1 && <Notice>只找到{language[index.languages[0]]}頁欄位，其他語言不會更新。</Notice>}
          <fieldset disabled={!writable}>
            <div className="ac-toggle" role="group" aria-label="招生說明方式">
              <button type="button" aria-pressed={!manual} onClick={() => change("mode")("status")}>依狀態產生中英文</button>
              <button type="button" aria-pressed={manual} onClick={() => change("mode")("custom")}>自訂文字</button>
            </div>
            {manual ? <>
              {index.languages.map((lang) => (
                <Field key={lang} label={language[lang] + "招生說明"} area rows={3} maxLength={240} value={values[lang]} onFocus={() => follow({lang})} onChange={change(lang)} />
              ))}
              <p className="ac-help">以每種語言第一處的文字為起點。請在下一步核對所有被取代的原文。</p>
            </> : <>
              <div className="ac-pair">
                <Field label="西元學年度（選填）" value={values.year} inputMode="numeric" maxLength={4} placeholder="例如 2027" onChange={change("year")} />
                <Field label="截止日（選填）" type="date" value={values.deadline} onChange={change("deadline")} />
              </div>
              {PROGRAMS.map(([key, name]) => (
                <label className="ac-program" key={key}>
                  <span>{name}</span>
                  <select value={values[key]} onChange={(e) => change(key)(e.target.value)}>
                    {Object.entries(STATUSES).map(([id, labels]) => <option key={id} value={id}>{labels[0]}</option>)}
                  </select>
                </label>
              ))}
              <p className="ac-help">超過截止日後，網站體檢與發布前檢查會提醒你更新。公開網站不會自動變更。</p>
            </>}
          </fieldset>
        </div>
        <aside className="ac-preview">
          <h4>發布後的招生說明</h4>
          {index.languages.map((lang) => (
            <div className="ac-line" key={lang}>
              <small>{lang === "zh" ? "加入與聯絡" : "Join & Contact"}</small>
              <p lang={lang === "zh" ? "zh-Hant" : "en"}>{admissionText(values, lang) || "尚未填寫"}</p>
            </div>
          ))}
          <Locations slots={index.slots} />
        </aside>
      </div>
      <PreviewButton writable={writable} />
    </form>
  );
}

function PreviewButton({ writable, children, disabled }) {
  return <div className="ac-footer">
    <span>{writable ? "確認後才會修改草稿" : "此來源僅供檢視"}</span>
    <div>{children}{writable && <Button type="submit" disabled={disabled}>預覽變更 <ArrowRight /></Button>}</div>
  </div>;
}

function PairChoice({ paper, select, onBack }) {
  return <div>
    <h3>這兩筆是同一篇論文嗎？</h3>
    <p>作者與年份相同，但沒有 DOI 可供比對。請核對原文，再決定要一起編輯或只改其中一筆。</p>
    <div className="ac-grid">
      {["zh", "en"].map((lang) => {
        const row = paper[lang];
        return <div key={lang} className="ac-line">
          <small>{row.group.path} · {row.year}</small>
          <p>{row.title}</p>
          <div>{row.authors}</div>
          <em>{row.venue}</em>
          <div>{row.url}</div>
          <Button variant="surface" onClick={() => select({ primary: row, [lang]: row })}>只編輯{language[lang]}頁</Button>
        </div>;
      })}
    </div>
    <div className="ac-footer">
      <Button variant="surface" onClick={onBack}>回到清單</Button>
      <Button onClick={() => select({ ...paper, confirmed: true })}>是同一篇，一起編輯</Button>
    </div>
  </div>;
}

function PaperEditor({ pages, catalog, paper, preview, onBack, p, onDraft }) {
  const [initial] = useState(() => paperFields(paper));
  const [fields, set] = useState(initial);
  const [selected, select] = useState(() => Math.max(0, catalog.destinations.findIndex((g) => g.primary.type === "recent")));
  const [looking, lookup] = useState(false);
  const [hint, setHint] = useState("");
  const destination = catalog.destinations[selected];
  const [focus, follow] = useState(null);
  const slots = useMemo(() => paperLocations(paper, destination), [paper, destination]);
  useEffect(() => {
    onDraft({ slots, fields, focus, dirty: JSON.stringify(fields) !== JSON.stringify(initial) });
  }, [onDraft, slots, fields, initial, focus]);
  const languages = slots.map(slot => slot.lang);
  const shared = (key) => (v) => set((s) => ({ ...s, [key]: v }));
  const local = (lang, key) => (v) => set((s) => ({ ...s, [lang]: { ...s[lang], [key]: v } }));
  const lookupDoi = async () => {
    lookup(true);
    try {
      const meta = await p.cloudCalls.lookupReference(fields.url.trim());
      const [year, authors, title, venue, url] = fieldValuesFor([{ label: "年份" }, { label: "作者" }, { label: "標題" }, { label: "出處" }, { kind: "link" }], meta);
      set((old) => {
        const result = { ...old, year: old.year || year, authors: old.authors || authors, url: url || old.url };
        for (const lang of languages) result[lang] = { title: old[lang].title || title, venue: old[lang].venue || venue };
        return result;
      });
      setHint("已帶入空白欄位，請確認作者與兩種語言的文字。");
    } catch (e) { setHint(e.message); }
    finally { lookup(false); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); preview(() => planPaper(pages, catalog, { paper, fields, destination, confirmed: paper?.confirmed })); }}>
      <div className="ac-grid">
        <div className="ac-main">
          <h3>{paper ? "編輯論文" : "新增論文"}</h3>
          {paper?.conflict && <Notice>兩頁資料不同。下方共用欄位先帶入中文頁內容，請在預覽時核對英文原文。</Notice>}
          {languages.length === 1 && <Notice>只更新{language[languages[0]]}頁，其他語言的內容維持原樣。</Notice>}
          <fieldset disabled={looking}>
            {!paper && <label className="field"><span>放入清單</span>
              <select value={selected} onChange={(e) => select(Number(e.target.value))}>
                {catalog.destinations.map(({ primary }, i) => <option key={i} value={i}>{primary.title} · {primary.path}</option>)}
              </select>
            </label>}
            <div className="ac-lookup">
              <Field label="DOI 或全文網址（選填）" value={fields.url} placeholder="10.1234/example" onChange={shared("url")} />
              {!paper && p.project.source.kind === "cloud" && p.cloudCalls?.lookupReference && <Button type="button" variant="soft" disabled={!fields.url.trim()} onClick={lookupDoi}>{looking ? "查詢中…" : "查 DOI"}</Button>}
            </div>
            {hint && <p role="status" className="ac-help">{hint}</p>}
            <div className="ac-author">
              <Field label="發表年份" inputMode="numeric" maxLength={4} value={fields.year} onChange={shared("year")} />
              <Field label="作者（依發表順序）" value={fields.authors} onChange={shared("authors")} />
            </div>
            {languages.map((lang) => (
              <div key={lang} className="ac-version" onFocus={() => follow({lang})}>
                <h4>{language[lang]}頁</h4>
                {lang === "en" && fields.zh.title && languages.length > 1 &&
                  <button type="button" className="text-link" onClick={() => set((s) => ({ ...s, en: { ...s.zh } }))}>沿用中文頁的標題與出處</button>}
                <Field label={language[lang] + "頁標題"} value={fields[lang].title} onChange={local(lang,"title")} />
                <Field label={language[lang] + "頁期刊或出處"} value={fields[lang].venue} onChange={local(lang,"venue")} />
              </div>
            ))}
          </fieldset>
        </div>
        <aside className="ac-preview">
          <h4>發表資訊預覽</h4>
          {languages.map((lang) => {
            const group = paper ? paper[lang].group : destination[lang];
            return <div className="ac-line" key={lang}>
              <small>{group.path} · {group.title}</small>
              <p>{fields[lang].title || "尚未填寫標題"}</p>
              <div>{[fields.authors, fields.year].filter(Boolean).join(" · ")}</div>
              <em>{fields[lang].venue}</em>
              <div>{fields.url}</div>
            </div>;
          })}
          {languages.length > 1 && <p className="ac-help">作者、年份和連結會一起更新，兩種語言的標題與期刊可以不同。</p>}
        </aside>
      </div>
      <PreviewButton writable disabled={looking}>
        <Button type="button" variant="surface" onClick={onBack}>回到清單</Button>
      </PreviewButton>
    </form>
  );
}

function paperLocations(paper, destination) {
  return ["zh", "en"].flatMap(lang => {
    const row = paper?.[lang];
    const group = paper ? row?.group : destination?.[lang];
    return group ? [{ path: group.path, at: group.at, label: group.title, lang, row, group }] : [];
  });
}

function Papers({ pages, writable, onTable, onAdd, onOpen, p, preview, onDraft, onReturn }) {
  const catalog = useMemo(() => academicPapers(pages), [pages]);
  const [selected, select] = useState(null);
  const [q, search] = useState("");
  useEffect(() => {
    if (!selected || (selected.suggested && !selected.confirmed)) {
      onDraft({ slots: paperLocations(selected, catalog.destinations[0]) });
    }
  }, [selected, catalog, onDraft]);
  if (selected?.suggested && !selected.confirmed) return <PairChoice paper={selected} select={select} onBack={() => select(null)} />;
  if (selected) return <PaperEditor pages={pages} onDraft={onDraft} catalog={catalog} paper={selected === "new" ? null : selected} p={p} preview={preview} onBack={() => onReturn(() => select(null))} />;
  const words = q.trim().toLowerCase();
  const shown = catalog.papers.filter((paper) => [paper.zh, paper.en].some((r) => r &&
    [r.year, r.title, r.authors, r.venue, r.url].join(" ").toLowerCase().includes(words)));
  const citations = catalog.citations.filter((c) => c.text.toLowerCase().includes(words));
  return <div className="ac-papers">
    <div className="ac-tools">
      <label className="ac-search"><MagnifyingGlass size={18} />
        <input type="search" value={q} onChange={(e) => search(e.target.value)} placeholder="搜尋標題、作者、年份或 DOI" aria-label="搜尋論文成果" />
      </label>
      {writable && catalog.destinations.length > 0 && <Button onClick={() => select("new")}><Plus />新增論文</Button>}
    </div>
    {catalog.issues.length > 0 && <Notice>
      <details><summary>有 {catalog.issues.length} 處需要核對</summary>{catalog.issues.map((item, i) => <p key={i}>{place(item.path)} · {item.reason}</p>)}</details>
    </Notice>}
    {catalog.unsupported.length > 0 && <Notice>以下頁面有清單含特殊格式或缺少欄位，已略過這些清單。請由原頁編輯。{catalog.unsupported.join("、")}</Notice>}
    <div className="ac-list">
      {shown.map((paper, i) => {
        const row = paper.primary;
        return <button key={i} className="ac-row" disabled={!writable} onClick={() => select(paper)}>
          <span className="ac-year">{row.year}</span>
          <span><strong>{row.title}</strong><small>{[row.authors, row.venue].filter(Boolean).join(" · ")}</small></span>
          <span className="ac-badge">{paper.conflict ? "待核對" : paper.suggested ? "待配對" : paper.zh && paper.en ? "中 / EN" : paper.zh ? "中文" : "EN"}</span>
          {writable && <ArrowRight size={18} />}
        </button>;
      })}
    </div>
    {citations.length > 0 && <div className="ac-list">
      <h4>整段引用 · {citations.length} 筆</h4>
      <p className="ac-help">為保留原有引用格式，點選後會開啟該頁的論文區塊。</p>
      {citations.map((c, i) => <button key={i} className="ac-row" onClick={() => onOpen(c.path, c.section)}>
        <span className="ac-year">{c.year || "—"}</span>
        <span>{c.text}<small>{c.heading} · {c.path}</small></span>
        <span className="ac-badge">開啟原頁</span><ArrowRight size={18} />
      </button>)}
    </div>}
    {!shown.length && !citations.length && <p className="ac-empty">{catalog.papers.length || catalog.citations.length ? "找不到符合的論文。" : "未找到可辨認的論文。請先在原頁加入論文清單。"}</p>}
    <div className="ac-footer">
      <span>{writable ? "分欄格式可直接編輯，整段引用可開啟原頁。" : "此來源僅供檢視"}</span>
      <div>{onTable && <button type="button" className="text-link" onClick={onTable}>論文與成員總表</button>}
        {onAdd && writable && <button type="button" className="text-link" onClick={onAdd}>引用格式與批次匯入</button>}</div>
    </div>
  </div>;
}

function Review({ updates, onBack, apply, p }) {
  const [visual, setVisual] = useState(false);
  const previewButton = useRef(null);
  if (visual) return <AcademicPreview updates={updates} p={p} onBack={() => {
    setVisual(false);
    requestAnimationFrame(() => previewButton.current?.focus());
  }} />;
  // Group only identical substitutions. Any divergent original is shown
  // independently, with the exact list of page paths still available.
  const groups = new Map();
  for (const { path, changes } of updates) for (const change of changes) {
    const lang = path.startsWith("en/") ? "en" : "zh";
    const key = JSON.stringify([lang, change.before, change.after, change.attach, change.paired]);
    if (!groups.has(key)) groups.set(key, { ...change, lang, slots: [] });
    groups.get(key).slots.push({ path, label: change.label });
  }
  return <>
    <div className="ac-view-heading">
      <h3>核對 {updates.length} 頁，共 {countChanges(updates)} 處變更</h3>
      <Button variant="surface" ref={previewButton} onClick={() => setVisual(true)}><Eye />訪客預覽</Button>
    </div>
    <div className="ac-review" tabIndex={0} aria-label="核對原文及更新內容">
      {[...groups.values()].map((change, i) => {
        const { slots, lang } = change;
        const paths = [...new Set(slots.map((s) => s.path))];
        const repeated = slots.length > 1;
        return <section key={i}>
          <h4>{repeated ? language[lang] + " · " + slots.length + " 處" : place(paths[0])}
            <small className={repeated ? "ac-paths" : ""}>{repeated ? paths.map(pageLabel).join("、") : paths[0]}</small>
          </h4>
          <div className="ac-change">
            <strong>{change.attach ? "納入招生同步" : repeated ? "招生說明" : change.label}</strong>
            {change.paired ? <div>連結對照紀錄，保留原文<br />{change.before}</div> :
              <div><div className="ac-before"><small>原文</small>{change.before || "（新增）"}</div>
                <div className="ac-after"><small>更新</small>{change.after}</div></div>}
          </div>
          {repeated && <details>
            <summary>查看 {slots.length} 處位置</summary>
            {slots.map((s, j) => <p key={j}>{s.path} · {s.label}</p>)}
          </details>}
        </section>;
      })}
    </div>
    <div className="ac-footer">
      <span>套用後仍需依原流程保存與發布。</span>
      <div><Button variant="surface" onClick={onBack}>返回編輯</Button><Button onClick={apply}>確認套用到草稿</Button></div>
    </div>
  </>;
}

export default function AcademicCenter({ p, initial, onClose, onTable, onAdd, onOpen, saveHint, intake, device, setDevice, onPending, setConfirm }) {
  const [admissions, setAdmissions] = useState(null);
  const [papers, setPapers] = useState(null);
  const [checking, setChecking] = useState(initial === "review");
  const panel = useRef(null);
  const review = useRef(null);
  const [pages, setPages] = useState(null);
  const [tab, setTab] = useState(initial === "review" ? "admissions" : initial);
  const [updates, setUpdates] = useState(null);
  const [done, setDone] = useState(false);
  const [revision, resetForm] = useState({ admissions: 0, papers: 0 });
  const [error, setError] = useState("");
  const top = useRef(null);
  const writable = p.project.source.writable;
  const pending = !!((admissions?.dirty && (!done || tab !== "admissions")) || (papers?.dirty && (!done || tab !== "papers")));
  useEffect(() => {
    onPending(pending);
    if (!pending) return;
    const warn = event => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending, onPending]);
  useEffect(() => {
    let alive = true;
    // A read-only snapshot. Browsing and cancelling must not populate the
    // editor's undo history. Keep existing, including unsaved, drafts first.
    async function snapshot() {
      const loaded = [];
      for (let i = 0; alive && i < p.pages.length; i += 6) {
        const group = await Promise.all(p.pages.slice(i, i + 6).map(async (path) => {
          const html = p.draftOf(path) ?? await p.project.source.readText(path);
          if (!html) throw new Error("無法讀取 " + path + "，請重新開啟後再試。");
          return { path, html };
        }));
        loaded.push(...group);
      }
      if (alive) setPages(loaded);
    }
    snapshot().catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [p.pages, p.project.source]);

  useEffect(() => {
    if (!pages) return;
    const active = updates ? review.current : top.current;
    active?.focus({ preventScroll: true });
    active?.closest('[role="dialog"]')?.scrollTo(0, 0);
    if (!updates && matchMedia("(max-width: 1100px)").matches) panel.current?.scrollIntoView({block:"start"});
  }, [updates, done, pages, tab]);

  useEffect(() => {
    if (error) (review.current || top.current)?.querySelector('[role="alert"]')?.scrollIntoView({ block: "nearest" });
  }, [error]);

  const preview = (build) => {
    try {
      const plan = build();
      if (!plan.length) throw new Error("內容沒有變更。");
      setError("");
      setUpdates(plan);
    } catch (e) { setError(e.message); }
  };
  // The other tab may also contain a proposal. Rebase its view on the
  // accepted snapshot without ever submitting that second form implicitly.
  const finish = (reverted = false) => {
    if (!pending) return onClose();
    if (!reverted) {
      const next = new Map(updates.map(u => [u.path, u.after]));
      setPages(pages.map(page => next.has(page.path) ? { ...page, html: next.get(page.path) } : page));
    }
    resetForm(old => ({ ...old, [tab]: old[tab] + 1 }));
    setTab(tab === "admissions" ? "papers" : "admissions");
    setError("");
    setUpdates(null);
    setDone(false);
  };
  const apply = () => {
    const batch = done ? updates.map((u) => ({ path: u.path, before: u.after, after: u.before })) : updates;
    if (!p.applyAcademicUpdates(batch)) {
      setError("網站內容已經改變。為避免覆寫，請關閉後重新開啟學術資料中心。");
      return;
    }
    if (done) {
      p.notify("已復原這次批次修改。");
      finish(true);
    } else setDone(true);
  };

  const model = tab === "papers" ? papers : admissions;
  const activeModel = useMemo(() => tab === "admissions" && checking && model
    ? { ...model, fields: null } : model, [model, checking, tab]);
  const back = () => { setError(""); setUpdates(null); };
  const returnToPapers = (go) => {
    const action = () => {
      setError("");
      go();
      panel.current?.scrollTo(0, 0);
    };
    if (!papers?.dirty) return action();
    setConfirm({
      title: "放棄這篇論文的修改？",
      description: "回到清單會清除這篇論文尚未套用的內容。招生欄位和已套用的草稿會保留。",
      confirmLabel: "放棄論文修改",
      confirmColor: "red",
      action,
    });
  };
  return <>
    <aside className="studio-right inspector ac-panel" ref={panel} role="dialog" aria-label="學術資料中心"
      onKeyDown={event => { if (event.key === "Escape" && !updates && !event.defaultPrevented) onClose(); }}>
      <div className="studio-panel-head">
        <strong>學術資料中心</strong>
        <button type="button" className="ac-jump" onClick={() => panel.current?.parentElement.querySelector(".ac-canvas")?.scrollIntoView({block:"start"})}>看即時預覽</button>
        <button type="button" aria-label="關閉" title="回到編輯器" onClick={onClose}><X size={19} /></button>
      </div>
      <div className={updates ? "ac-paused" : "academics"} ref={top} tabIndex={-1}>
        {!pages && !error && <p role="status">正在讀取中英文頁面…</p>}
        {pages && <div hidden={!!updates} onChangeCapture={() => { if (error) setError(""); }}>
          <div className="ac-tabs">
            {[["admissions", "招生資訊", GraduationCap], ["papers", "論文成果", BookOpen]].map(([id, label, Icon]) =>
              <button key={id} aria-pressed={tab === id} onClick={() => { setError(""); setTab(id); }}>
                <Icon size={20} />{label}
                {(id === "papers" ? papers : admissions)?.dirty && <span className="unsaved-dot" aria-hidden="true" title="尚未套用" />}
              </button>)}
          </div>
          <div key={"admissions-" + revision.admissions} hidden={tab !== "admissions"}>
            <IntakeReview tracker={intake} pages={pages} onExpanded={setChecking} initialOpen={initial === "review"} onClose={onClose}>
              <Admissions pages={pages} onDraft={setAdmissions} writable={writable} preview={preview} today={intake?.today || taipeiDate()} />
            </IntakeReview>
          </div>
          <div key={"papers-" + revision.papers} hidden={tab !== "papers"}><Papers pages={pages} onReturn={returnToPapers} onDraft={setPapers} writable={writable} onTable={onTable} onAdd={onAdd} onOpen={onOpen} p={p} preview={preview} /></div>
        </div>}
        {!updates && error && <div role="alert" className="ac-error">{error}</div>}
      </div>
    </aside>
    <AcademicLivePreview pages={pages} model={activeModel} p={p} panel={panel} device={device} setDevice={setDevice} />
    {updates && <Modal wide open onClose={done ? () => finish() : back} title="學術資料中心"
      description={done ? "草稿已更新，訪客版維持原樣。" : "確認每個頁面的原文和更新內容後再套用。"}>
      <div className="academics" ref={review} tabIndex={-1}>
        {!done && <Review p={p} updates={updates} apply={apply} onBack={back} />}
        {done && <div className="ac-empty" role="status">
          <CheckCircle size={40} weight="duotone" />
          <h3>已更新 {updates.length} 頁草稿</h3>
          <p>{saveHint || (p.autosave.on ? "系統會自動保存，需要發布後訪客才會看到。" : "請回到編輯器按「保存」，將修改寫回網站檔案。")}</p>
          <div className="ac-actions"><Button variant="surface" onClick={apply}>復原這次修改</Button><Button onClick={() => finish()}>{pending ? (tab === "admissions" ? "繼續編輯論文" : "繼續編輯招生") : "回到編輯器"}</Button></div>
        </div>}
        {error && <div role="alert" className="ac-error">{error}</div>}
      </div>
    </Modal>}
  </>;
}
