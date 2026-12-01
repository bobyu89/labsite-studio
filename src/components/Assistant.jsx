// AI 助手: the teacher writes what they want changed; the assistant answers
// with proposals, shown here as cards. A proposal changes nothing until the
// teacher presses 套用, and the assistant never publishes.
//
// Shown inside AssistantDock, the floating window apart from the editing
// columns.
import React, { useEffect, useRef, useState } from "react";
import { Button } from "@radix-ui/themes";
import { Check, WarningCircle, ArrowCounterClockwise, MapPin, X, DotsSixVertical } from "@phosphor-icons/react";
import { useDragReorder } from "../hooks/useDragReorder";
import { editHtml } from "../site/page.js";
import { previewCitation } from "../site/quickAdd.js";
import { readNews } from "../site/news.js";
import { blanksIn } from "../site/promptBank.js";
import { COMMANDS } from "../site/design.js";
import { modelCatalog, cleanModelChoice, selectedModel, modelName, AUTO } from "../site/aiModels.js";
import { partialString } from "../site/streamJson.js";
import { buildContext, resolveChanges, applyTextChange, applyPublication, applyAddItem, fillBlock, newsItem, turnSummary, notesMessage, restorePlan, MAX_NOTES, NOTE_LENGTH } from "../site/assistant.js";
import { sectionOf } from "./Comments.jsx";

const same = (a, b) => String(a).replace(/\s+/g, " ").trim() === String(b).replace(/\s+/g, " ").trim();

// An editable value inside a proposal: the teacher can adjust the wording
// before applying it.
function Value({ label, value, onChange, disabled, rows = 2, lang }) {
  return (
    <label className="ai-value">
      <span>{label}</span>
      <textarea value={value} rows={rows} lang={lang} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

const MOTION = { none: "不動", subtle: "輕微", lively: "活潑" };
function ThemeValue({ value }) {
  const v = String(value || "").trim();
  if (/^#[0-9a-f]{3,8}$/i.test(v))
    return (
      <span className="ai-swatch">
        <i style={{ background: v }} />
        {v}
      </span>
    );
  return <span className="ai-swatch">{MOTION[v] || v}</span>;
}

function Card({ card, onChange, onApply, onDismiss, onRestore, busy }) {
  const done = card.state === "applied";
  const off = !!card.state || !card.ok;
  const set = (patch) => onChange({ ...card, ...patch });
  const pub = card.type === "add_publication" ? previewCitation(card.values) : null;
  return (
    <div className={"ai-card" + (done ? " applied" : card.state === "dismissed" || !card.ok ? " off" : "")}>
      <div className="ai-card-head">
        <strong>{card.title}</strong>
        {card.where && <span>{card.where}</span>}
      </div>
      <div className="ai-card-body">
        {(card.type === "set_text" || card.type === "set_site") && (
          <>
            {card.before !== undefined && card.before !== "" && (
              <div className="ai-before">
                <span>現在</span>
                <p>{card.before}</p>
              </div>
            )}
            <Value
              label="改成"
              value={card.after}
              rows={Math.min(8, Math.max(2, Math.ceil(String(card.after).length / 22)))}
              disabled={off}
              onChange={(after) => set(card.type === "set_text" ? { after } : { after, value: after })}
            />
          </>
        )}
        {card.type === "add_news" && (
          <>
            <div className="ai-row">
              <label className="ai-value">
                <span>日期</span>
                <input type="date" value={card.date} disabled={off} onChange={(e) => set({ date: e.target.value })} />
              </label>
              <div className="ai-value">
                <span>分類</span>
                <p>{card.category}</p>
              </div>
            </div>
            <Value label="中文" value={card.zh} disabled={off} onChange={(zh) => set({ zh })} />
            <Value label="英文" value={card.en} lang="en" disabled={off} onChange={(en) => set({ en })} />
            {card.link && (
              <div className="ai-value">
                <span>連結</span>
                <p className="ai-link">{card.link}</p>
              </div>
            )}
          </>
        )}
        {card.type === "add_item" &&
          card.values.map((v, i) => (
            <Value
              key={i}
              label={v.label}
              value={v.value}
              disabled={off}
              onChange={(value) => set({ values: card.values.map((x, j) => (j === i ? { ...x, value } : x)) })}
            />
          ))}
        {card.type === "add_section" && (
          <>
            {card.texts.map((v, i) => (
              <Value
                key={"t" + i}
                label={v.label}
                value={v.value}
                disabled={off}
                onChange={(value) => set({ texts: card.texts.map((x, j) => (j === i ? { ...x, value } : x)) })}
              />
            ))}
            {card.rows.map((row, r) => (
              <fieldset key={"r" + r} className="ai-row-group">
                <legend>第 {r + 1} 項</legend>
                {row.map((v, i) => (
                  <Value
                    key={i}
                    label={v.label}
                    value={v.value}
                    rows={1}
                    disabled={off}
                    onChange={(value) => set({ rows: card.rows.map((rw, k) => (k === r ? rw.map((x, j) => (j === i ? { ...x, value } : x)) : rw)) })}
                  />
                ))}
              </fieldset>
            ))}
          </>
        )}
        {card.type === "set_theme" && (
          <>
            {card.reason && <p className="ai-reason">{card.reason}</p>}
            <ul className="ai-theme-rows">
              {(card.rows || []).map((r) => (
                <li key={r.key}>
                  <span>{r.label}</span>
                  <ThemeValue value={r.before} />
                  <span aria-hidden="true">→</span>
                  <ThemeValue value={r.after} />
                </li>
              ))}
            </ul>
          </>
        )}
        {pub && (
          <div className="ai-before">
            <span>網站上會顯示成</span>
            <p>
              <strong className="quick-add-num">1. </strong>
              {pub.parts.map((part, i) => (part.tag === "strong" ? <strong key={i}>{part.text}</strong> : part.tag === "em" ? <em key={i}>{part.text}</em> : <span key={i}>{part.text}</span>))}
              {pub.link && <> <u>{pub.link.label}</u></>}
            </p>
          </div>
        )}
        {card.problem && (
          <p className="ai-problem">
            <WarningCircle size={16} /> {card.problem}
          </p>
        )}
      </div>
      {done ? (
        <>
          <p className="ai-done">
            <Check size={16} weight="bold" /> 已套用，還沒發布。
            {card.restore && !card.confirmRestore && (
              <button type="button" className="ai-restore" disabled={busy} onClick={() => onRestore(false)}>
                <ArrowCounterClockwise size={14} /> 還原這次修改
              </button>
            )}
          </p>
          {card.confirmRestore && (
            <div className="ai-restore-confirm" role="alert">
              <p>「{card.confirmRestore.join("」「")}」在這次修改之後又改過。還原會把這一頁退回套用之前的樣子，之後在這一頁做的修改也會一起取消。</p>
              <div className="ai-card-actions">
                <Button color="orange" disabled={busy} onClick={() => onRestore(true)}>
                  還是要還原
                </Button>
                <Button variant="surface" color="gray" onClick={() => onChange({ ...card, confirmRestore: null })}>
                  不用了
                </Button>
              </div>
            </div>
          )}
        </>
      ) : card.state === "restored" ? (
        <p className="ai-done muted">
          <ArrowCounterClockwise size={15} /> 已還原這次修改。{card.restore?.pages ? "按上方的「復原」可以再套用回來。" : ""}
        </p>
      ) : card.state === "dismissed" ? (
        <p className="ai-done muted">沒有套用。</p>
      ) : card.ok ? (
        <div className="ai-card-actions">
          <Button color="orange" disabled={busy} onClick={onApply}>
            套用
          </Button>
          <Button variant="surface" color="gray" disabled={busy} onClick={onDismiss}>
            不要
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export default function Assistant({ p, selected, sections = [], sectionCount = sections.length, open, onOpen, seed, onAudit, onPins }) {
  const [turns, setTurns] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(null);
  const [live, setLive] = useState(""); // the reply so far, while it is written
  const input = useRef(null);
  const end = useRef(null);
  const nextId = useRef(1);
  // The newest project state, for reading a page just after an edit landed.
  const latest = useRef(p);
  latest.current = p;
  useEffect(() => {
    if (open) end.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length, busy, open]);
  // A request picked from 版面靈感: put it in the box to be filled in.
  useEffect(() => {
    if (!seed?.text) return;
    onOpen?.();
    // A ready request (e.g. 請 AI 助手翻譯) goes straight out.
    if (seed.send) {
      send(seed.text);
      return;
    }
    setText(seed.text);
    setTimeout(() => {
      const box = input.current;
      if (!box) return;
      box.focus();
      const at = seed.text.indexOf("［");
      if (at >= 0) box.setSelectionRange(at, seed.text.indexOf("］", at) + 1);
    }, 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed?.n]);

  const inEnglish = p.current?.startsWith("en/");
  const prompts = [
    { label: "檢查這一頁的錯字", send: "檢查這一頁有沒有錯字或不通順的地方。" },
    p.pair && !inEnglish && { label: "把這個區塊翻成英文", send: "把我現在選的這個區塊翻成英文，放到英文頁對應的位置。" },
    p.news?.ok && !p.news.sheetId && { label: "加一則最新消息", fill: "加一則最新消息：" },
    { label: "這個要去哪裡改？", fill: "我想改的是：" },
  ].filter(Boolean);

  const [blankWarn, setBlankWarn] = useState(false);
  // 模型: what the admin allows (平台設定); the teacher's pick is remembered in this browser.
  // The models this site's plan includes (方案), within what the admin allows.
  const choice = cleanModelChoice(p.cloudSite?.aiModels ?? p.cloud?.me?.aiModels);
  const canCommand = p.cloudSite?.plan ? p.cloudSite.plan.features.includes("commands") : true;
  const [modelPick, setModelPick] = useState(() => {
    try {
      return localStorage.getItem("labsite.ai.model") || "";
    } catch {
      return "";
    }
  });
  const model = selectedModel(modelPick, choice);
  const catalog = modelCatalog(choice);
  const chooseModel = (k) => {
    setModelPick(k);
    try {
      localStorage.setItem("labsite.ai.model", k);
    } catch {
      /* private window */
    }
  };
  const [commandsOpen, setCommandsOpen] = useState(() => {
    try {
      return localStorage.getItem("labsite.ai.commands") !== "closed";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("labsite.ai.commands", commandsOpen ? "open" : "closed");
    } catch {
      /* private mode */
    }
  }, [commandsOpen]);
  // command: a 設計規範 command id (design.js COMMANDS); the typed text, if
  // any, goes with it as the teacher's own note.
  async function send(message, command = null, extra = {}) {
    const ask = message.trim();
    if ((!command && ask.length < 2) || busy) return false;
    const cmd = command ? COMMANDS.find((c) => c.id === command) : null;
    // ［　］ left in a typed request is asked about once; in 標註 the words are the teacher's own.
    if (!cmd && !extra.commentIds && blanksIn(ask) && !blankWarn) {
      setBlankWarn(true);
      return false;
    }
    setBlankWarn(false);
    onOpen?.();
    setText("");
    setBusy(true);
    const history = turns.slice(-8).map((t) => ({ role: t.role, text: turnSummary(t) }));
    const said = cmd ? `【${cmd.name}】${ask ? " " + ask : ""}` : ask;
    setTurns((t) => [...t, { id: nextId.current++, role: "user", text: said, command: cmd?.id }]);
    try {
      const pairHtml = p.pair ? await p.ensureLoaded(p.pair) : null;
      const siteText = p.siteData?.text ?? null;
      const { context, index } = buildContext({ path: p.current, html: p.html, pairPath: p.pair, pairHtml, siteText, pages: p.pages, labelOf: p.labelOf, selected });
      let raw = "";
      const r = await p.ai.ask({ message: ask, history, context, model, ...(cmd ? { command: cmd.id } : {}) }, (piece) => {
        raw += piece;
        setLive(partialString(raw, "reply"));
      });
      const cards = resolveChanges(r.changes, index, { siteText, labelOf: p.labelOf, theme: p.theme }).map((c) => ({ ...c, id: nextId.current++, state: null }));
      setRemaining(r.remaining ?? null);
      setTurns((t) => [...t, { id: nextId.current++, role: "assistant", text: r.reply, cards, model: r.model, modelName: r.modelName, auto: model === AUTO, ...extra }]);
      return true;
    } catch (e) {
      setTurns((t) => [...t, { id: nextId.current++, role: "assistant", text: e.message, error: true, cards: [] }]);
      return false;
    } finally {
      setBusy(false);
      setLive("");
    }
  }

  // Applied proposals are numbered in the order they were applied (還原這次修改 needs it).
  const applied = useRef(0);
  const patchCard = (turnId, card) => {
    if (card.state === "applied" && card.restore && card.restore.seq === undefined) card = { ...card, restore: { ...card.restore, seq: ++applied.current } };
    setTurns((t) => t.map((turn) => (turn.id === turnId ? { ...turn, cards: turn.cards.map((c) => (c.id === card.id ? card : c)) } : turn)));
  };

  // Applies one proposal. Page edits are tried on a copy first: when the
  // page has changed since the assistant read it, nothing is written.
  async function apply(turnId, card) {
    const stale = (problem) => patchCard(turnId, { ...card, ok: false, problem });
    const tryEdit = async (page, mutate) => {
      const html = await p.ensureLoaded(page);
      return html !== null && editHtml(html, mutate) !== html;
    };
    if (card.type === "set_text") {
      if (!card.after.trim()) return stale("文字是空白的。要刪掉內容，請在預覽點選後自己清除。");
      const mutate = applyTextChange(card);
      if (!(await tryEdit(card.target.page, mutate))) return stale("這段文字在助手讀過之後已經改過了，所以沒有套用。請再說一次要怎麼改。");
      const restore = { pages: [await record(card.target.page, mutate)] };
      p.editPage(card.target.page, mutate);
      if (card.target.page === p.current) {
        p.setSelected(card.target.section);
        p.setFocus(null);
      }
      return patchCard(turnId, { ...card, state: "applied", restore });
    }
    if (card.type === "add_publication") {
      const t = card.target;
      const values = card.values;
      if (!(await tryEdit(t.page, applyPublication({ values }, t.list)))) return stale("這個論文清單在助手讀過之後已經變動了，所以沒有加入。請再說一次，或用左邊的「＋ 論文」。");
      const restore = { pages: [await record(t.page, applyPublication({ values }, t.list))] };
      p.editPage(t.page, applyPublication({ values }, t.list));
      if (t.pair && t.pairList && (await tryEdit(t.pair, applyPublication({ values }, t.pairList)))) {
        restore.pages.push(await record(t.pair, applyPublication({ values }, t.pairList)));
        p.editPage(t.pair, applyPublication({ values }, t.pairList));
      }
      return patchCard(turnId, { ...card, state: "applied", restore });
    }
    if (card.type === "add_news") {
      const news = p.siteData ? readNews(p.siteData.text) : null;
      if (!news?.ok || news.sheetId) return stale("這個網站的最新消息現在不能直接新增，請到左邊的「最新消息」。");
      if (!card.zh.trim()) return stale("中文內容是空白的。");
      if (news.items.some((x) => x.date === card.date && same(x.content, card.zh))) return stale("已經有一則同一天、同樣內容的消息。");
      p.setNewsItems([newsItem(card), ...news.items]);
      return patchCard(turnId, { ...card, state: "applied", restore: { news: newsItem(card) } });
    }
    if (card.type === "add_item") {
      const t = card.target;
      if (!(await tryEdit(t.page, applyAddItem(card)))) return stale("這個清單在助手讀過之後已經變動了，所以沒有加入。請再說一次。");
      const restore = { pages: [await record(t.page, applyAddItem(card))] };
      p.editPage(t.page, applyAddItem(card));
      if (t.page === p.current) p.setSelected(t.section);
      return patchCard(turnId, { ...card, state: "applied", restore });
    }
    if (card.type === "add_section") {
      if (card.after >= sectionCount) return stale("這一頁的區塊在助手讀過之後變少了，請再說一次要放在哪裡。");
      // The new block may also go into the other language's page: note both pages before and after.
      const touched = [p.current, p.pair].filter(Boolean);
      const before = {};
      for (const page of touched) before[page] = await p.ensureLoaded(page);
      await p.insertBlock(card.after, "catalog", { id: card.block, fill: (section) => fillBlock(section, card), quiet: true });
      await new Promise((r) => setTimeout(r, 80));
      const pages = touched
        .map((page) => ({ page, before: before[page], after: latest.current.draftOf(page) }))
        .filter((x) => typeof x.before === "string" && typeof x.after === "string" && x.after !== x.before);
      return patchCard(turnId, { ...card, state: "applied", ...(pages.length ? { restore: { pages } } : {}) });
    }
    if (card.type === "set_theme") {
      p.setTheme({ vars: Object.fromEntries(card.rows.map((r) => [r.key, r.after])) });
      const known = card.rows.every((r) => typeof r.before === "string" && r.before.trim());
      return patchCard(turnId, { ...card, state: "applied", ...(known ? { restore: { theme: Object.fromEntries(card.rows.map((r) => [r.key, r.before])) } } : {}) });
    }
    if (card.type === "set_site") {
      try {
        p.setSiteField(card.key, card.after);
      } catch (e) {
        return stale(e.message);
      }
      return patchCard(turnId, { ...card, state: "applied", ...(card.before ? { restore: { site: { key: card.key, value: card.before } } } : {}) });
    }
  }

  // What a page is now and what it becomes, for 還原這次修改.
  async function record(page, mutate) {
    const before = await p.ensureLoaded(page);
    return { page, before, after: editHtml(before, mutate) };
  }
  // 還原這次修改: undoes one applied proposal, whichever page it was on. A page
  // edited again since is only put back after the teacher says so (force).
  async function restore(turnId, card, force) {
    const r = card.restore;
    if (!r) return;
    if (r.pages) {
      const now = {};
      for (const x of r.pages) now[x.page] = await p.ensureLoaded(x.page);
      const plan = restorePlan(r.pages, now);
      if (plan.changed.length && card.type === "set_text") {
        // The page moved on, but this text is still as the assistant left it: put just this text back.
        const back = applyTextChange({ target: { ...card.target, value: card.after }, after: card.target.value });
        const html = now[card.target.page];
        if (typeof html === "string" && editHtml(html, back) !== html) {
          p.editPage(card.target.page, back);
          return patchCard(turnId, { ...card, state: "restored", confirmRestore: null });
        }
      }
      if (plan.changed.length && !force) return patchCard(turnId, { ...card, confirmRestore: plan.changed.map((page) => p.labelOf(page)) });
      for (const x of plan.write) p.setPageHtml(x.page, x.before);
      // Putting a whole page back also takes away what was applied to it afterwards.
      if (plan.changed.length) {
        const gone = new Set(plan.changed);
        setTurns((t) =>
          t.map((turn) =>
            turn.cards
              ? { ...turn, cards: turn.cards.map((c) => (c.id !== card.id && c.state === "applied" && c.restore?.seq > r.seq && c.restore.pages?.some((x) => gone.has(x.page)) ? { ...c, state: "restored", confirmRestore: null } : c)) }
              : turn,
          ),
        );
      }
    }
    if (r.theme) p.setTheme({ vars: r.theme });
    if (r.site) {
      try {
        p.setSiteField(r.site.key, r.site.value);
      } catch (e) {
        return patchCard(turnId, { ...card, confirmRestore: null, problem: e.message });
      }
    }
    if (r.news) {
      const news = p.siteData ? readNews(p.siteData.text) : null;
      if (news?.ok) p.setNewsItems(news.items.filter((x) => !(x.date === r.news.date && same(x.content, r.news.content))));
    }
    patchCard(turnId, { ...card, state: "restored", confirmRestore: null });
  }

  /* -------------------------------------------------- 標註多處，一次送出 */
  // Notes per page: { [page]: [{ id, section, anchor, text, commentId }] }.
  const [notes, setNotes] = useState({});
  const [noteText, setNoteText] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const titleOf = (i) => sections[i]?.title || "區塊 " + (i + 1);
  // A note follows its block when blocks are added or moved (same rule as 留言).
  const pageNotes = (notes[p.current] || [])
    .map((n) => ({ ...n, section: sectionOf({ section: n.section, anchor: n.anchor }, sections) }))
    .filter((n) => n.section !== null);
  const openComments = (p.comments?.list || []).filter((c) => c.page === p.current && !c.resolvedAt && sectionOf(c, sections) !== null && !pageNotes.some((n) => n.commentId === c.id));
  const putNotes = (list) => setNotes((all) => ({ ...all, [p.current]: list }));
  const addNote = () => {
    const body = noteText.trim().slice(0, NOTE_LENGTH);
    if (!body || pageNotes.length >= MAX_NOTES || selected === null || selected === undefined || !sections.length) return;
    putNotes([...pageNotes, { id: nextId.current++, section: selected, anchor: sections[selected]?.title || "", text: body }]);
    setNoteText("");
  };
  const takeComments = () =>
    putNotes(
      [...pageNotes, ...openComments.map((c) => ({ id: nextId.current++, section: sectionOf(c, sections), anchor: sections[sectionOf(c, sections)]?.title || "", text: String(c.body).slice(0, NOTE_LENGTH), commentId: c.id }))].slice(0, MAX_NOTES),
    );
  // The list is emptied only once the assistant has answered: a failed request keeps every note.
  const sendNotes = async () => {
    if (!pageNotes.length || busy) return;
    const list = pageNotes;
    const page = p.current;
    const sent = new Set(list.map((n) => n.id));
    const ok = await send(notesMessage(list.map((n) => ({ section: n.section, title: titleOf(n.section), text: n.text }))), null, { commentIds: list.map((n) => n.commentId).filter(Boolean) });
    if (ok) setNotes((all) => ({ ...all, [page]: (all[page] || []).filter((n) => !sent.has(n.id)) }));
  };
  // 拖拉排序: the order of the notes is the order of the numbers on the page and in the request.
  const noteList = useRef(null);
  const [moved, setMoved] = useState("");
  const moveNote = (from, to) => {
    if (to < 0 || to >= pageNotes.length || to === from) return;
    const next = [...pageNotes];
    next.splice(to, 0, next.splice(from, 1)[0]);
    putNotes(next);
    setMoved(`「${next[to].text.slice(0, 20)}」移到第 ${to + 1} 項，共 ${next.length} 項`);
  };
  const noteDrag = useDragReorder(noteList, moveNote, { hold: true });
  // Numbered pins on the annotated blocks in the preview.
  const pinKey = notesOpen ? pageNotes.map((n) => n.id + ":" + n.section).join(",") : "";
  useEffect(() => {
    onPins?.(notesOpen ? pageNotes.map((n, i) => ({ id: "s" + n.section, n: i + 1 })) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinKey, p.current]);
  useEffect(() => () => onPins?.([]), []); // eslint-disable-line react-hooks/exhaustive-deps
  const resolveComments = async (turn) => {
    try {
      for (const id of turn.commentIds) await p.comments.resolve(id, true);
      setTurns((t) => t.map((x) => (x.id === turn.id ? { ...x, commentsDone: true } : x)));
    } catch (e) {
      p.setError(e.message);
    }
  };

  // 全部套用: one after another, each checked against the page as it is
  // by then; a proposal that no longer fits says so on its own card.
  async function applyAll(turn) {
    for (const card of turn.cards) {
      if (!card.ok || card.state) continue;
      await apply(turn.id, card);
      // Let the page take this change in before the next proposal notes what it started from (還原這次修改).
      await new Promise((r) => setTimeout(r, 60));
    }
  }

  const form = (
    <form
      className="ai-form-box"
      onSubmit={(e) => {
        e.preventDefault();
        send(text);
      }}
    >
      <label>
        <span className="sr-only">想怎麼改</span>
        <textarea
          ref={input}
          rows={text.length > 40 ? 3 : 2}
          value={text}
          maxLength={4000}
          placeholder={turns.length ? "還想怎麼改？" : "想改什麼，直接寫"}
          onChange={(e) => {
            setText(e.target.value);
            setBlankWarn(false);
          }}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter is a new line. Not while choosing characters in an input method.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(text);
            }
          }}
        />
      </label>
      <button type="submit" disabled={busy || text.trim().length < 2}>
        送出
      </button>
    </form>
  );
  const blankNote = blankWarn && (
    <p className="small-note warn-note" role="status">
      還有 {blanksIn(text)} 個［　］沒有填。照樣送出就再按一次；助手不會自己猜那些內容。
    </p>
  );

  return (
    <div className="ai-panel">
      <div className="ai-turns">
        {turns.length === 0 && (
          <div className="ai-rules">
            <p>
              <strong>先給你看，再動手。</strong>助手只會提出建議，每個修改都要你按「套用」。
            </p>
            <p>
              <strong>不會自己發布。</strong>套用後只是草稿，要你按「發布」才上線。
            </p>
            <p>
              <strong>不確定就問。</strong>日期、姓名不清楚時，助手會先問，不自己猜。
            </p>
          </div>
        )}
        {turns.map((turn) =>
          turn.role === "user" ? (
            <p key={turn.id} className="ai-said">
              {turn.text}
            </p>
          ) : (
            <div key={turn.id} className="ai-answer">
              {turn.text && <p className={turn.error ? "ai-error" : ""}>{turn.text}</p>}
              {turn.model && choice.allowed.length > 1 && (
                <span className="ai-model-tag">{(turn.auto ? "自動：" : "") + (turn.modelName || modelName(turn.model, choice))}</span>
              )}
              {turn.cards.map((card) => (
                <Card
                  key={card.id}
                  card={card}
                  busy={p.busy}
                  onChange={(next) => patchCard(turn.id, next)}
                  onApply={() => apply(turn.id, card)}
                  onDismiss={() => patchCard(turn.id, { ...card, state: "dismissed" })}
                  onRestore={(force) => restore(turn.id, card, force)}
                />
              ))}
              {turn.cards.filter((c) => c.ok && !c.state).length > 1 && (
                <button type="button" className="ai-apply-all" disabled={p.busy} onClick={() => applyAll(turn)}>
                  全部套用（{turn.cards.filter((c) => c.ok && !c.state).length} 項）
                </button>
              )}
              {turn.commentIds?.length > 0 &&
                (turn.commentsDone ? (
                  <p className="small-note">已把 {turn.commentIds.length} 則留言標成已處理。</p>
                ) : (
                  <button type="button" className="text-link ai-resolve" onClick={() => resolveComments(turn)}>
                    <Check size={13} /> 處理好了，把這 {turn.commentIds.length} 則留言標成已處理
                  </button>
                ))}
            </div>
          ),
        )}
        {busy && !live && (
          <p className="ai-waiting" role="status">
            助手正在看這一頁…
          </p>
        )}
        {busy && live && (
          <div className="ai-answer ai-live" aria-live="polite">
            <p>{live}</p>
            <p className="ai-waiting">正在寫修改建議…</p>
          </div>
        )}
        <span ref={end} />
      </div>
      <div className="ai-foot">
        {canCommand ? (
          <details className="ai-commands" open={commandsOpen} onToggle={(e) => setCommandsOpen(e.currentTarget.open)}>
            <summary>設計規範指令</summary>
            <div className="ai-command-grid">
              {COMMANDS.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  disabled={busy || (c.local && !onAudit)}
                  title={`${c.does}${c.dont ? "（" + c.dont + "）" : ""}`}
                  onClick={() => {
                    if (c.local) return onAudit?.();
                    send(text, c.id);
                  }}
                >
                  <strong>{c.name}</strong>
                  <span>{c.does}</span>
                </button>
              ))}
            </div>
            <p className="small-note">按一個指令，助手就照設計規範看這一頁；輸入框裡寫的字會一起送出當補充。</p>
          </details>
        ) : (
          <p className="small-note ai-locked">「設計規範指令」是 Pro 方案的功能。直接用文字告訴助手想怎麼改，一樣可以。</p>
        )}
        {choice.allowed.length > 1 && (
          <div className="ai-model">
            <label>
              <span>模型</span>
              <select value={model} disabled={busy} onChange={(e) => chooseModel(e.target.value)} aria-describedby="ai-model-note">
                {choice.allowed.map((k) => (
                  <option key={k} value={k}>
                    {modelName(k, choice)}
                  </option>
                ))}
              </select>
            </label>
            <small id="ai-model-note">
              {model === AUTO
                ? "依你的要求自動選：錯字、格式用快的模型，翻譯、改寫用強的模型。"
                : catalog[model]?.note || ""}
            </small>
          </div>
        )}
        <details className="ai-notes" open={notesOpen} onToggle={(e) => setNotesOpen(e.currentTarget.open)}>
          <summary>
            <MapPin size={15} /> 標註多處，一次送出{pageNotes.length ? `（${pageNotes.length}）` : ""}
          </summary>
          <p className="small-note">在預覽點要改的區塊，下面寫一句要怎麼改，按「加入」。全部標好再一次送出，助手會逐項提出修改。</p>
          {pageNotes.length > 0 && (
            <ol className="ai-note-list" ref={noteList} data-list>
              {pageNotes.map((n, i) => (
                <li key={n.id} data-row className={noteDrag.rowClass(i, pageNotes.length).trim()}>
                  {pageNotes.length > 1 ? (
                    <button
                      type="button"
                      className="drag-handle ai-note-handle"
                      aria-label={`第 ${i + 1} 項「${n.text.slice(0, 20)}」：拖曳，或按上下方向鍵調整順序`}
                      title="拖曳調整順序（鍵盤：上下方向鍵）"
                      onPointerDown={(e) => noteDrag.start(e, i)}
                      onKeyDown={(e) => {
                        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                        e.preventDefault();
                        const to = i + (e.key === "ArrowUp" ? -1 : 1);
                        moveNote(i, to);
                        // Focus stays with the note that moved.
                        requestAnimationFrame(() => noteList.current?.querySelectorAll(".ai-note-handle")[Math.max(0, Math.min(pageNotes.length - 1, to))]?.focus());
                      }}
                    >
                      <DotsSixVertical size={16} weight="bold" />
                    </button>
                  ) : (
                    <span />
                  )}
                  <span className="ai-pin">{i + 1}</span>
                  <span className="ai-note-body">
                    <button type="button" className="text-link" onClick={() => p.setSelected(n.section)} title="在預覽裡找到這個區塊">
                      {titleOf(n.section)}
                    </button>
                    {n.commentId ? <em>留言</em> : null}
                    <span>{n.text}</span>
                  </span>
                  <button type="button" className="icon-link" aria-label={"拿掉第 " + (i + 1) + " 項標註"} onClick={() => putNotes(pageNotes.filter((x) => x.id !== n.id))}>
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ol>
          )}
          <span className="sr-only" role="status" aria-live="polite">
            {moved}
          </span>
          {pageNotes.length < MAX_NOTES ? (
            <form
              className="ai-note-add"
              onSubmit={(e) => {
                e.preventDefault();
                addNote();
              }}
            >
              <label>
                <span>
                  目前選到：<strong>{sections.length ? titleOf(selected ?? 0) : "這一頁沒有區塊"}</strong>
                </span>
                <input type="text" value={noteText} maxLength={NOTE_LENGTH} placeholder="這裡要怎麼改？例如：標題改短一點" onChange={(e) => setNoteText(e.target.value)} disabled={busy || !sections.length} />
              </label>
              <button type="submit" disabled={busy || !noteText.trim() || !sections.length}>
                加入
              </button>
            </form>
          ) : (
            <p className="small-note">一次最多 {MAX_NOTES} 項，先送出這些再標下一批。</p>
          )}
          {openComments.length > 0 && pageNotes.length < MAX_NOTES && (
            <button type="button" className="text-link" onClick={takeComments}>
              帶入這一頁還沒處理的留言（{openComments.length} 則）
            </button>
          )}
          {pageNotes.length > 0 && (
            <button type="button" className="ai-apply-all" disabled={busy} onClick={sendNotes}>
              一次送出（{pageNotes.length} 項）
            </button>
          )}
        </details>
        <div className="ai-prompts">
          {prompts.map((x) => (
            <button
              type="button"
              key={x.label}
              disabled={busy}
              onClick={() => {
                if (x.send) return send(x.send);
                setText(x.fill);
                input.current?.focus();
              }}
            >
              {x.label}
            </button>
          ))}
        </div>
        {form}
        {blankNote}
        <p className="small-note">
          {remaining !== null ? `這個網站今天還剩 ${remaining} 點 AI 點數。` : ""}這一頁的文字會送到 AI 服務（Anthropic）處理。
        </p>
      </div>
    </div>
  );
}
