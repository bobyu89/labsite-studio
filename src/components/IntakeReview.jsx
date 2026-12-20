import React, { useId, useMemo, useRef, useState } from "react";
import { Button } from "@radix-ui/themes";
import { ArrowSquareOut, CalendarCheck, CaretDown, CheckCircle } from "@phosphor-icons/react";
import { admissionIndex, taipeiDate } from "../site/admissions.js";
import { REVIEW_SOURCES, intakeIdentity, intakeSummary, reviewInputError, reviewProblem, shiftDay } from "../site/intakeReview.js";
import { publishedExamples } from "../site/academicRelease.js";
import "./IntakeReview.css";

function Statements({ label, summary, siteUrl }) {
  const links = siteUrl && summary ? publishedExamples([{ kind: "admissions", after: summary.lines }], siteUrl) : [];
  return <section className="intake-copy">
    <h4>{label} <small>{summary?.pages || 0} 頁 · {summary?.count || 0} 處</small></h4>
    {!summary?.count && <p>沒有已標記的招生說明。</p>}
    {summary?.lines.map(({ lang, text, locations }, i) => <div key={i}>
      <small>{lang === "en" ? "英文" : "中文"} · {locations.length} 處</small>
      <p lang={lang === "en" ? "en" : "zh-Hant"}>{text || "（空白）"}</p>
    </div>)}
    {links.length > 0 && <div className="intake-links">
      {links.map(({ href, path, lang }) => <a key={path} href={href} target="_blank" rel="noopener noreferrer" title={path}>
        {lang === "en" ? "看英文公開頁" : "看中文公開頁"}<ArrowSquareOut size={16} />
      </a>)}
    </div>}
    {!!summary?.count && <details>
      <summary>查看位置</summary>
      <ul>{summary.lines.flatMap((line) => line.locations).map(({ path, label }, i) =>
        <li key={i}>{path} · {label}</li>)}</ul>
    </details>}
  </section>;
}

function RecordForm({ tracker }) {
  const { today, data, save, demo } = tracker;
  const reminder = data.review?.nextDate > today ? data.review.nextDate : "";
  const [editing, setEditing] = useState(!data.review || !data.review.matches || tracker.notice?.kind === "due");
  const [source, setSource] = useState("");
  const [nextDate, setNext] = useState(reminder);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recorded, setRecorded] = useState(false);
  const problem = reviewProblem(data.live, today);
  const submit = async (event) => {
    event.preventDefault();
    const input = { source, nextDate };
    const message = reviewInputError(input, today);
    if (message) return setError(message);
    setBusy(true);
    try {
      await save(input);
      setEditing(false);
      setRecorded(true);
      setSource("");
      setNext("");
      setError("");
    } catch (e) {
      setError(e.message || "無法登記。請重新讀取。");
    } finally {
      setBusy(false);
    }
  };
  if (problem) return <p className="intake-issue">{problem}</p>;
  if (!save) return <p>可協助修改並送審。由網站老師核對公開內容、登記下一次核對日。</p>;
  if (!editing) return <div className="intake-result">
    {recorded && <span role="status"><CheckCircle size={18} />已登記核對，網站內容維持原狀。</span>}
    <button className="text-link" type="button" onClick={() => { setNext(reminder); setEditing(true); }}>再次核對</button>
  </div>;
  return <form className="intake-form" onSubmit={submit}>
    <h4>登記公開版核對紀錄</h4>
    <p>核對對象是學生現在看到的文字。{demo ? "試用紀錄只留在這個分頁。" : "紀錄僅供網站維護團隊查看。"}不會保存草稿或發布網站。</p>
    <fieldset disabled={busy} onChange={() => setError("")}>
      <label>核對依據
        <select value={source} required onChange={(e) => setSource(e.target.value)}>
          <option value="">請選擇</option>
          {Object.entries(REVIEW_SOURCES).map(([id, title]) => <option value={id} key={id}>{title}</option>)}
        </select>
      </label>
      <label>下次核對日（選填）
        <input type="date" min={shiftDay(today, 1)} value={nextDate} onChange={(e) => setNext(e.target.value)} />
      </label>
    </fieldset>
    <p className="intake-hint">以台北時間為準，當天起在編輯器提醒。{reminder ? "清空日期後確認會取消原提醒。" : "留白則不設定提醒。"}招生截止日不受影響。</p>
    {error && <p role="alert" className="intake-issue">{error}</p>}
    <div className="intake-form-actions">
      {data.review && <Button type="button" variant="surface" disabled={busy} onClick={() => { setError(""); setSource(""); setEditing(false); }}>取消</Button>}
      <Button type="submit" disabled={busy}><CalendarCheck size={18} />{busy ? "登記中…" : "確認公開內容正確"}</Button>
    </div>
  </form>;
}

function Record({ review }) {
  return <div className="intake-record">
    <strong>{review.matches ? "上次核對" : "上次核對的內容與目前公開版不同"}</strong>
    <span>{taipeiDate(new Date(review.at))}　{review.by} · {REVIEW_SOURCES[review.source]}</span>
    <span>核對版本 {review.published.slice(0, 7)}{review.nextDate ? "　下次核對 " + review.nextDate : "　未設定下次核對日"}</span>
  </div>;
}

// Keep edits mounted when the teacher checks the public copy. The two
// forms have different effects and should never compete for the same click.
export default function IntakeReview({ tracker, pages, initialOpen = false, onClose, onExpanded, children }) {
  const [open, setOpen] = useState(initialOpen);
  const { data, today } = tracker || {};
  const draft = useMemo(() => data?.published ? intakeSummary(admissionIndex(pages, today)) : null, [pages, today, data?.published]);
  const available = !!(draft && (data.live?.count || data.review || draft.count));
  React.useEffect(() => { onExpanded?.(open && available); }, [onExpanded, open, available]);
  return <>
    {tracker && <ReviewPanel tracker={tracker} draft={draft} open={open} setOpen={setOpen} onClose={onClose} />}
    <div hidden={open && (available || tracker?.loading)}>{children}</div>
  </>;
}

function ReviewPanel({ tracker, draft, open: expanded, setOpen: setExpanded, onClose }) {
  const region = useId();
  const toggle = useRef(null);
  const { data, today, loading, error, reload, notice } = tracker;
  if (loading) return <p className="intake-loading" role="status">正在核對公開版招生資訊…</p>;
  if (error) return <div className="intake-issue" role="alert">
    {error} 仍可編輯草稿。 <button type="button" className="text-link" onClick={reload}>重新讀取公開版</button>
  </div>;
  if (!data?.published) return <p className="intake-loading">尚未首次發布，目前只有草稿。</p>;
  const { live, review, form } = data;
  if (!live?.count && !review && !draft.count) return null;
  const different = !live || intakeIdentity(live) !== intakeIdentity(draft);
  const message = different ? "公開版與草稿的招生內容不同" : "公開版與草稿的招生內容相同";
  return <div className={"intake-review" + (notice || different ? " attention" : "")}>
    <button type="button" ref={toggle} className="intake-toggle" aria-expanded={expanded} aria-controls={region}
      aria-label={expanded ? "收起公開版與核對紀錄" : "查看公開版與核對紀錄"} onClick={() => setExpanded(!expanded)}>
      <CalendarCheck size={23} />
      <span>
        <strong>{notice?.text || message}</strong>
        <small>{notice ? message : review?.nextDate ? "下次核對 " + review.nextDate : "核對訪客看到的內容，設定下次提醒"}</small>
      </span>
      <span className="intake-toggle-label">{expanded ? "收起" : "查看與核對"}<CaretDown size={16} /></span>
    </button>
    <div id={region} hidden={!expanded}>
      {expanded && <div className="intake-detail">
        <div className="intake-meta">
          <span>公開版本 {data.published.slice(0, 7)}</span>
          {reload && <button type="button" className="text-link" onClick={reload}>重新讀取公開版</button>}
        </div>
        <div className={"intake-copies" + (different ? " compare" : "")}>
          <Statements label="訪客現在看到" summary={live} siteUrl={tracker.siteUrl} />
          {different && <Statements label="目前草稿" summary={draft} />}
        </div>
        {different && !reviewProblem(live, today) && <p className="intake-issue">修改草稿後仍須發布，學生才會看到新內容。</p>}
        {form?.on && <p>招生報名表開關已開啟（{form.page}）。停止收件時請另外核對「招生報名表」設定。</p>}
        {review && <Record review={review} />}
        <RecordForm key={data.published} tracker={tracker} />
        <div className="intake-exit">
          <button type="button" className="text-link" onClick={() => {
            setExpanded(false);
            toggle.current.focus();
            toggle.current.scrollIntoView({ block: "nearest" });
          }}>編輯招生草稿</button>
          <Button type="button" variant="surface" onClick={onClose}>回到編輯器</Button>
        </div>
      </div>}
    </div>
  </div>;
}
