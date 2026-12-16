// 遠端修改: a teacher writes one sentence from outside the editor (LINE, by
// way of the lab platform) and the server applies the assistant's proposals
// to the draft itself. Everything here is pure; cloud/src/remote.js reads and
// writes the files.
//
// The same proposals, checks and edits as the editor's assistant
// (assistant.js). What differs is who presses 套用: here nobody does, so only
// the kinds of change that need no look at the layout are applied, each page
// is written back with safeEdit, and nothing is published.
import { parsePage, serializePage, roundTrip } from "./page.js";
import { applyTextChange, applyPublication, applyAddItem, newsItem } from "./assistant.js";
import { readNews, writeNews } from "./news.js";
import { patchSiteField } from "./siteData.js";
import { merge3 } from "./merge.js";
import { pageLabel } from "./labels.js";

/* ------------------------------------------------------------ safe writing */
// linkedom writes these SVG elements in lower case, which browsers then do
// not recognise. Only matters for markup the edit itself adds (a copied list
// item with an icon in it); untouched lines never come from linkedom.
const SVG_NAMES = [
  "altGlyph", "altGlyphDef", "altGlyphItem", "animateColor", "animateMotion", "animateTransform", "clipPath",
  "feBlend", "feColorMatrix", "feComponentTransfer", "feComposite", "feConvolveMatrix", "feDiffuseLighting",
  "feDisplacementMap", "feDistantLight", "feDropShadow", "feFlood", "feFuncA", "feFuncB", "feFuncG", "feFuncR",
  "feGaussianBlur", "feImage", "feMerge", "feMergeNode", "feMorphology", "feOffset", "fePointLight",
  "feSpecularLighting", "feSpotLight", "feTile", "feTurbulence", "foreignObject", "glyphRef", "linearGradient",
  "radialGradient", "textPath",
];
const SVG_CASE = new Map(SVG_NAMES.map((n) => [n.toLowerCase(), n]));
const SVG_LOWER = new RegExp("<(/?)(" + [...SVG_CASE.keys()].join("|") + ")(?=[\\s>/])", "g");
const svgCase = (text) => text.replace(SVG_LOWER, (_, slash, name) => "<" + slash + SVG_CASE.get(name));

// Applies a page edit and returns the original file with only the edited
// lines changed. → { ok: true, html } or { ok: false, reason }:
//   "stale"    the edit no longer fits the page (mutate returned false)
//   "same"     the edit changed nothing
//   "conflict" the edit is on a line this parser cannot write back faithfully
//   "verify"   the merged file does not read back as the edited page
export function safeEdit(html, mutate) {
  const base = svgCase(roundTrip(html));
  const page = parsePage(html);
  if (mutate(page.doc, page) === false) return { ok: false, reason: "stale" };
  const theirs = svgCase(serializePage(page));
  if (theirs === base) return { ok: false, reason: "same" };
  if (base === html) return { ok: true, html: theirs };
  const merged = merge3(base, html, theirs);
  if (!merged.ok) return { ok: false, reason: "conflict" };
  if (svgCase(roundTrip(merged.text)) !== theirs) return { ok: false, reason: "verify" };
  return { ok: true, html: merged.text };
}

/* ------------------------------------------------------------ which page */
const PUBLICATION_PAGE = /(^|\/)(publications?|conferences?|papers?|pubs)\.html?$/i;
const MEMBERS_PAGE = /(^|\/)(members?|team|people|students?)\.html?$/i;
const HOME_NAMES = ["首頁", "主頁", "home", "index"];
const visible = (html) =>
  String(html || "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const squash = (s) => String(s || "").replace(/\s+/g, "").toLowerCase();

// The Chinese page a message is about. pages: [{ path, label, html? }] (the
// site's pages, other-language ones included or not). → { page, why }:
//   "named"   the message starts with the page's name and a colon
//   "label"   the page's name appears in the message
//   "quote"   text the message quotes (「…」) is on that page only
//   "topic"   the message is about publications / members and the site has such a page
//   "home"    none of the above
export function pickPage(message, pages) {
  const text = String(message || "");
  const zh = pages.filter((p) => !p.path.startsWith("en/"));
  if (!zh.length) return { page: null, why: "none" };
  const home = zh.find((p) => p.path === "index.html") || zh[0];
  const names = (p) => [p.label, pageLabel(p.path), p.path, p.path.replace(/\.html?$/, ""), ...(p === home ? HOME_NAMES : [])].map(squash).filter((x) => x.length >= 2);

  const head = text.match(/^\s*[「『【\[]?([^「」『』【】\[\]:：\n]{1,30})[」』】\]]?\s*[:：]/);
  if (head) {
    const named = zh.find((p) => names(p).includes(squash(head[1]).replace(/頁$/, "")) || names(p).includes(squash(head[1])));
    if (named) return { page: named.path, why: "named" };
  }

  const flat = squash(text);
  const mentioned = zh
    .flatMap((p) => names(p).map((name) => ({ p, name })))
    .filter((x) => /[^\x00-\x7f]/.test(x.name) ? flat.includes(x.name) : new RegExp("(^|[^a-z0-9])" + x.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^a-z0-9])").test(text.toLowerCase()))
    .sort((a, b) => b.name.length - a.name.length);
  if (mentioned.length && mentioned.every((x) => x.p === mentioned[0].p || x.name.length < mentioned[0].name.length)) return { page: mentioned[0].p.path, why: "label" };

  const quotes = [...text.matchAll(/[「『“"]([^「」『』“”"]{2,80})[」』”"]/g)].map((m) => squash(m[1]));
  for (const q of quotes) {
    const hits = zh.filter((p) => typeof p.html === "string" && squash(visible(p.html)).includes(q));
    if (hits.length === 1) return { page: hits[0].path, why: "quote" };
  }

  if (/doi\.org|\b10\.\d{4,9}\/|論文|期刊|發表|publication/i.test(text)) {
    const pubs = zh.find((p) => PUBLICATION_PAGE.test(p.path));
    if (pubs) return { page: pubs.path, why: "topic" };
  }
  if (/成員|學生|碩士生|博士生|研究生|助理|畢業|member/i.test(text)) {
    const team = zh.find((p) => MEMBERS_PAGE.test(p.path));
    if (team) return { page: team.path, why: "topic" };
  }
  return { page: home.path, why: "home" };
}

/* --------------------------------------------------------- applying cards */
const REASONS = {
  stale: "這個地方在助手讀過之後已經變動了，所以沒有改。請再說一次。",
  same: "和現在的內容一樣，不需要修改。",
  conflict: "這一行含有從這裡改不了的內容，請到編輯器裡改。",
  verify: "改完檢查時發現結果和預期不一樣，為了安全沒有保存。請到編輯器裡改。",
};
const EDITOR_ONLY = "這種修改要看著版面確認，請到編輯器裡做。";
const short = (s, n = 60) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

// Applies resolved cards (assistant.js resolveChanges) to the files they
// name. texts: { path: text } of every page the cards may touch, plus the
// site data file. → { texts: only the files that changed, applied, skipped }
// where applied / skipped are [{ type, title, where, before?, after?, why? }].
export function applyCards(cards, texts, { dataPath = "js/data.js" } = {}) {
  const now = { ...texts };
  const applied = [];
  const skipped = [];
  const grown = new Map(); // a list that already took an item: its count moved on
  const bump = (key) => grown.set(key, (grown.get(key) || 0) + 1);
  const line = (card, extra = {}) => ({ type: card.type, title: card.title || "", where: card.where || "", ...extra });
  const edit = (page, mutate) => {
    if (typeof now[page] !== "string") return { ok: false, reason: "stale" };
    const r = safeEdit(now[page], mutate);
    if (r.ok) now[page] = r.html;
    return r;
  };
  // Texts first: adding an item moves the items after it.
  const order = { set_text: 0, set_site: 1, add_news: 2, add_item: 3, add_publication: 4 };
  const sorted = cards.map((card, i) => ({ card, i })).sort((a, b) => (order[a.card.type] ?? 9) - (order[b.card.type] ?? 9) || a.i - b.i);

  for (const { card } of sorted) {
    if (!card.ok) {
      skipped.push(line(card, { why: card.problem || "無法套用。" }));
      continue;
    }
    if (card.type === "set_text") {
      const r = edit(card.target.page, applyTextChange(card));
      if (r.ok) applied.push(line(card, { before: short(card.before), after: short(card.after, 120) }));
      else skipped.push(line(card, { why: REASONS[r.reason] }));
    } else if (card.type === "set_site") {
      try {
        now[dataPath] = patchSiteField(now[dataPath], card.key, card.after);
        applied.push(line(card, { before: short(card.before), after: short(card.after, 120) }));
      } catch (e) {
        skipped.push(line(card, { why: e.message }));
      }
    } else if (card.type === "add_news") {
      const news = typeof now[dataPath] === "string" ? readNews(now[dataPath]) : null;
      if (!news?.ok || news.sheetId) skipped.push(line(card, { why: "這個網站的最新消息現在不能直接新增，請到編輯器的「最新消息」。" }));
      else if (!String(card.zh || "").trim()) skipped.push(line(card, { why: "中文內容是空白的。" }));
      else {
        now[dataPath] = writeNews(now[dataPath], [newsItem(card), ...news.items]);
        applied.push(line(card, { where: card.date + "・" + card.category, after: short(card.zh, 120) }));
      }
    } else if (card.type === "add_item") {
      const t = card.target;
      const key = t.page + "#" + t.section + "/" + t.path.join(".");
      const r = edit(t.page, applyAddItem({ ...card, target: { ...t, count: t.count + (grown.get(key) || 0) } }));
      if (r.ok) {
        bump(key);
        applied.push(line(card, { after: short(card.values.map((v) => v.value).filter(Boolean).join("／"), 120) }));
      } else skipped.push(line(card, { why: REASONS[r.reason] }));
    } else if (card.type === "add_publication") {
      const t = card.target;
      const add = (page, list) => {
        const key = page + "#" + list.section + "/" + list.path.join(".");
        const r = edit(page, applyPublication({ values: card.values }, { ...list, count: list.count + (grown.get(key) || 0) }));
        if (r.ok) bump(key);
        return r;
      };
      const r = add(t.page, t.list);
      if (r.ok) {
        const both = !!(t.pair && t.pairList && add(t.pair, t.pairList).ok);
        applied.push(line(card, { after: short(card.values.text, 120), ...(t.pair && !both ? { note: "英文頁沒有加進去，請到編輯器補上。" } : {}) }));
      } else skipped.push(line(card, { why: REASONS[r.reason] }));
    } else skipped.push(line(card, { why: EDITOR_ONLY }));
  }
  const changed = Object.fromEntries(Object.entries(now).filter(([path, text]) => text !== texts[path]));
  return { texts: changed, applied, skipped };
}

/* ------------------------------------------------------------- the answer */
// What the teacher reads back, in plain text (LINE has no formatting).
export function remoteSummary({ reply = "", pageLabel: page = "", applied = [], skipped = [], previewUrl = "", reviewInEditor = false, published = false }) {
  const out = [];
  if (reply) out.push(reply);
  if (applied.length) {
    out.push((published ? "已改好並發布：" : "已改到草稿（還沒公開）：") + "\n" + applied.map((x) => "・" + x.title + (x.where ? "（" + x.where.replace(/[。．.]\s*$/, "") + "）" : "") + (x.after ? "\n　" + (x.before ? "「" + x.before + "」→" : "") + "「" + x.after + "」" : "") + (x.note ? "\n　" + x.note : "")).join("\n"));
  }
  if (skipped.length) out.push("沒有改的：\n" + skipped.map((x) => "・" + x.title + "：" + x.why).join("\n"));
  if (applied.length && !published) {
    if (previewUrl) out.push("預覽：" + previewUrl);
    out.push(reviewInEditor ? "請到編輯器核對所有修改後再發布。回「還原」只取消這次修改。" : "回「發布」就公開；回「還原」取消這次修改。");
  } else if (!applied.length && !skipped.length && page) out.push("（這次看的是「" + page + "」。要改別頁，請在開頭寫頁面名稱，例如「研究：把第一段改短」。）");
  return out.join("\n\n");
}
