// Shown in the 發布 confirmation: every saved change that would go live, by
// person, so nobody publishes someone else's half-finished work by surprise.
import React, { useState } from "react";
import DiffView from "./DiffView";
import { CheckCircle, Warning, Info } from "@phosphor-icons/react";
import { pageLabel } from "../site/labels.js";
import { publishedExamples } from "../site/academicRelease.js";

const when = (t) => new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(t);

function ReleaseEntry({ item }) {
  return <div className="ac-release-entry">
    <small>{item.lang === "zh" ? "中文" : "英文"} · {item.locations.length} 處</small>
    <span lang={item.lang === "zh" ? "zh-Hant" : "en"}>{item.text || "（空白）"}</span>
  </div>;
}

export function AcademicSummary({ changes, remindForm = false }) {
  if (!changes?.length) return null;
  return <div className="ac-release">
    {changes.map(({ kind, pageCount, before, after }) => (
      <section key={kind}>
        <strong>{kind === "admissions" ? "招生資訊" : "分欄論文"} · {pageCount} 頁有變更</strong>
        <p>{after.length ? "發布後的內容" : "原有欄位已移除或改用其他格式，請核對原文。"}</p>
        {after.slice(0, 2).map((item, i) => <ReleaseEntry item={item} key={i} />)}
        {after.length > 2 && <details>
          <summary>查看其餘 {after.length - 2} 筆內容</summary>
          {after.slice(2).map((item, i) => <ReleaseEntry item={item} key={i} />)}
        </details>}
        {kind === "admissions" && remindForm && (
          <p>招生報名表獨立運作。若已停止收件，請老師另外確認是否要關閉表單。</p>
        )}
        <details>
          <summary>核對原文與頁面</summary>
          {before.length ? before.map((item, i) => <ReleaseEntry item={item} key={i} />) :
            <p>目前公開版本沒有對應的已標記內容。</p>}
          <p>涉及頁面</p>
          <ul>{[...new Set([...before, ...after].flatMap((item) => item.locations.map((l) => l.path)))].map((path) =>
            <li key={path}>{path}</li>)}</ul>
        </details>
      </section>
    ))}
  </div>;
}

export function PublishedAcademics({ changes, siteUrl, onForm }) {
  if (!changes?.length) return null;
  const examples = publishedExamples(changes, siteUrl);
  const showForm = onForm && changes.some((item) => item.kind === "admissions");
  if (!examples.length && !showForm) return null;
  return <div className="ac-published">
    {examples.length > 0 && <>
      <strong>到公開頁面核對這次更新</strong>
      <div>{examples.map(({ href, lang, path }) => (
        <a key={path} href={href} target="_blank" rel="noopener noreferrer" title={path}>
          {pageLabel(path)}（{lang === "en" ? "英文" : "中文"}）
        </a>
      ))}</div>
    </>}
    {showForm && <p>
      發布和回到上一版都不會更動招生報名表的開關。
      <button type="button" className="text-link" onClick={onForm}>檢查報名表設定</button>
    </p>}
  </div>;
}

export default function PublishSummary({ pending, me, p }) {
  if (pending === null) return <p className="small-note">無法確認待發布的內容。請重新整理後再試。</p>;
  const byAuthor = new Map();
  for (const c of pending.commits) {
    if (!byAuthor.has(c.author)) byAuthor.set(c.author, []);
    byAuthor.get(c.author).push(c);
  }
  const others = [...byAuthor.keys()].filter((a) => a !== me);
  return (
    <div className="publish-summary">
      {[...byAuthor].map(([author, commits]) => (
        <section key={author}>
          <strong>{author === me ? "你保存的" : author + " 保存的"}</strong>
          <ul>
            {commits.slice(0, 6).map((c) => (
              <li key={c.id}>
                {c.message} <span className="muted">{when(c.at)}</span>
              </li>
            ))}
            {commits.length > 6 && <li className="muted">還有 {commits.length - 6} 筆較早的修改</li>}
          </ul>
        </section>
      ))}
      {pending.commits.length === 0 && <p className="small-note">沒有新的修改。</p>}
      {others.length > 0 && (
        <p className="warn-note small-note">
          這次也會發布 {others.join("、")} 的修改。如果對方還在改，可以先問一下再發布。
        </p>
      )}
      {pending.files.length > 0 && <p className="small-note">共 {pending.files.length} 個檔案會更新。</p>}
      {p && pending.files.length > 0 && <SeeChanges p={p} expected={pending.expected} files={pending.files} />}
    </div>
  );
}

const checkPlace = (page) => (page ? pageLabel(page) + (page.startsWith("en/") ? "（英文）" : "") : "研究室資料");

// The pre-publish check (publishCheck.js): what still looks unfinished. It
// never blocks publishing; "去修改" jumps to the page (or the site data tab).
// typoPages / onTypos: changed pages the AI assistant can read for typos.
function TypoAsk({ pages, onTypos }) {
  if (!onTypos || !pages?.length) return null;
  return (
    <p className="small-note typo-ask">
      想再確定沒有錯字？請 AI 助手看：
      {pages.map((page, i) => (
        <React.Fragment key={page}>
          {i > 0 && "、"}
          <button type="button" className="text-link" onClick={() => onTypos(page)}>
            {checkPlace(page)}
          </button>
        </React.Fragment>
      ))}
    </p>
  );
}

export function PublishChecks({ checks, onOpen, typoPages, onTypos }) {
  if (checks === null) return <p className="small-note">部分檔案讀取失敗，沒有完成發布前檢查。請重新整理並再次確認。</p>;
  if (!checks.length)
    return (
      <>
        <p className="check-ok">
          <CheckCircle size={18} weight="fill" /> 發布前檢查：沒有發現範例文字、示意圖、壞掉的連結或中英不同步。
        </p>
        <TypoAsk pages={typoPages} onTypos={onTypos} />
      </>
    );
  const warns = checks.filter((c) => c.level === "warn");
  return (
    <div className="publish-checks">
      <strong className="publish-checks-title">
        {warns.length ? `發布前檢查：有 ${warns.reduce((n, c) => n + c.total, 0)} 處看起來還沒完成` : "發布前檢查：有幾個小建議"}
      </strong>
      {checks.map((c) => (
        <details key={c.kind} className={"check-group " + c.level} open={c.level === "warn" && checks.length <= 2}>
          <summary>
            {c.level === "warn" ? <Warning size={17} /> : <Info size={17} />}
            <span>
              {c.title}
              {c.design && <code className="rule-id">{c.kind}</code>}
              <b>{c.total} 處</b>
            </span>
          </summary>
          <p className="small-note">{c.hint}</p>
          <ul>
            {c.items.map((it) => (
              <li key={it.page || "site"}>
                <span className="check-page">
                  {checkPlace(it.page)}
                  <span className="muted">（{it.count}）</span>
                </span>
                <span className="check-examples">{it.examples.join("、")}</span>
                {onOpen && (
                  <button type="button" className="text-link" onClick={() => onOpen(it.page, c.kind)}>
                    去修改
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}
      <p className="small-note">這些不會擋住發布；如果是刻意保留的，可以直接發布。</p>
      <TypoAsk pages={typoPages} onTypos={onTypos} />
    </div>
  );
}

// 看改了什麼 in the 發布 dialog: the saved changes against the live site.
function SeeChanges({ p, expected, files }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="publish-diff">
      <button type="button" className="text-link" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "收起" : "看改了什麼（和網站目前版本比較）"}
      </button>
      {open && <DiffView p={p} from={expected?.published} to={expected?.draft} files={files} />}
    </div>
  );
}
