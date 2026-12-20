// Page model for real static sites: parse HTML, expose sections and editable
// fields, apply edits, and serialize back with the original formatting intact.
// Uses the global DOMParser (browser, or linkedom in tests).
import { isAllowedEmbed } from "./embeds.js";

const SKIP_TAGS = new Set([
  "script",
  "style",
  "svg",
  "noscript",
  "template",
  "iframe",
  "input",
  "textarea",
  "select",
]);
const INLINE_TAGS = new Set([
  "span",
  "a",
  "strong",
  "em",
  "b",
  "i",
  "small",
  "code",
  "sup",
  "sub",
  "br",
  "time",
  "mark",
  "abbr",
  "u",
]);
export const TAG_LABELS = {
  h1: "主標題",
  h2: "區塊標題",
  h3: "小標題",
  h4: "子標題",
  h5: "子標題",
  h6: "子標題",
  p: "段落",
  li: "清單項目",
  span: "文字",
  a: "連結",
  button: "按鈕",
  label: "欄位標籤",
  option: "選項",
  figcaption: "圖說",
  time: "時間",
  td: "表格內容",
  th: "表格標題",
  dt: "名稱",
  dd: "內容",
  strong: "粗體",
  em: "強調",
  b: "粗體",
  i: "斜體",
  small: "小字",
  blockquote: "引言",
  div: "文字區",
  img: "圖片",
};

/* ------------------------------------------------------- parse / serialize */
export function parsePage(html) {
  if (typeof html !== "string") throw new Error("頁面內容必須是文字。");
  const eol = html.includes("\r\n") ? "\r\n" : "\n";
  const text = html.replace(/\r\n?/g, "\n");
  const doctype = (text.match(/^﻿?\s*<!doctype[^>]*>/i) || [
    "<!DOCTYPE html>",
  ])[0].trim();
  const headGap = (text.match(/<html[^>]*>(\s*)<head/i) || ["", ""])[1];
  const tail = text.match(/(\s*)<\/body>(\s*)<\/html>(\s*)$/i);
  const meta = {
    eol,
    doctype,
    headGap,
    bodyGap: tail ? tail[1] : "\n",
    tailInner: tail ? tail[2] : "\n",
    tailOuter: tail ? tail[3] : "\n",
    ...collectOriginals(text),
  };
  const doc = new DOMParser().parseFromString(text, "text/html");
  return { doc, meta };
}

export function serializePage({ doc, meta }) {
  let out = doc.documentElement.outerHTML;
  // Parsers move whitespace after </body> and </html> into the body; put the
  // original tail back exactly as it was.
  out = out.replace(
    /\s*<\/body>\s*<\/html>\s*$/,
    () => meta.bodyGap + "</body>" + meta.tailInner + "</html>" + meta.tailOuter,
  );
  if (meta.headGap)
    out = out.replace(/^(<html[^>]*>)<head/, (_, open) => open + meta.headGap + "<head");
  // Browsers write SVG leaves as <path …></path> (linkedom as <path … />);
  // use the self-closing form only where the original file did.
  const leaf = (tag, attrs) =>
    !meta.selfClosing || meta.selfClosing.has("<" + tag + attrs + "/>")
      ? "<" + tag + attrs + "/>"
      : "<" + tag + attrs + "></" + tag + ">";
  out = out.replace(SVG_LEAF, (_, tag, attrs) => leaf(tag, attrs)).replace(SVG_SPACED, (_, tag, attrs) => leaf(tag, attrs));
  out = restoreOriginals(out, meta);
  out = meta.doctype + "\n" + out;
  return meta.eol === "\r\n" ? out.replace(/\n/g, "\r\n") : out;
}

export const roundTrip = (html) => serializePage(parsePage(html));

/* Browsers re-serialise every tag and text run in a canonical form: attributes
   joined by one space, values double-quoted with & and " escaped, valueless
   attributes as name="", entities normalised, empty SVG leaves as <path></path>.
   We predict that canonical form for each original tag and text run that
   differs from it, and swap the original back in after serialisation. Anything
   the user actually edited no longer matches and simply keeps the browser's
   form, so a saved file differs from the original only where content changed. */
const SVG_TAGS =
  "rect|stop|path|circle|line|polyline|polygon|ellipse|use|image|animate";
const SVG_LEAF = new RegExp("<(" + SVG_TAGS + ")((?:\\s[^<>]*)?)></\\1>", "g");
const SVG_SPACED = new RegExp("<(" + SVG_TAGS + ")((?:\\s[^<>]*?)?)\\s/>", "g");
const SVG_SELF_CLOSED = new RegExp("<(" + SVG_TAGS + ")((?:\\s[^<>]*?)?)\\s*/>", "g");
const TAG_RE = /<[a-zA-Z][^<>]*>/g;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const NAMED = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  times: "×",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  middot: "·",
  bull: "•",
  trade: "™",
  deg: "°",
};
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === "#")
      return String.fromCodePoint(
        e[1] === "x" || e[1] === "X"
          ? parseInt(e.slice(2), 16)
          : parseInt(e.slice(1), 10),
      );
    return Object.hasOwn(NAMED, e) ? NAMED[e] : m;
  });
}
const escapeAttr = (v) =>
  v.replace(/&/g, "&amp;").replace(/ /g, "&nbsp;").replace(/"/g, "&quot;");
const escapeText = (v) =>
  v
    .replace(/&/g, "&amp;")
    .replace(/ /g, "&nbsp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
// The HTML parser lowercases tag and attribute names, then restores the
// camelCase of known SVG names (the spec's "adjust SVG attributes/tag names"
// tables); browsers serialise with those adjusted names, so the canonical
// form has to predict them or a file written as viewbox="…" would come back
// as viewBox="…" on every save.
const caseMap = (names) => new Map(names.map((n) => [n.toLowerCase(), n]));
const SVG_TAG_CASE = caseMap([
  "altGlyph", "altGlyphDef", "altGlyphItem", "animateColor", "animateMotion", "animateTransform",
  "clipPath", "feBlend", "feColorMatrix", "feComponentTransfer", "feComposite", "feConvolveMatrix",
  "feDiffuseLighting", "feDisplacementMap", "feDistantLight", "feDropShadow", "feFlood", "feFuncA",
  "feFuncB", "feFuncG", "feFuncR", "feGaussianBlur", "feImage", "feMerge", "feMergeNode",
  "feMorphology", "feOffset", "fePointLight", "feSpecularLighting", "feSpotLight", "feTile",
  "feTurbulence", "foreignObject", "glyphRef", "linearGradient", "radialGradient", "textPath",
]);
const SVG_ATTR_CASE = caseMap([
  "attributeName", "attributeType", "baseFrequency", "baseProfile", "calcMode", "clipPathUnits",
  "diffuseConstant", "edgeMode", "filterUnits", "glyphRef", "gradientTransform", "gradientUnits",
  "kernelMatrix", "kernelUnitLength", "keyPoints", "keySplines", "keyTimes", "lengthAdjust",
  "limitingConeAngle", "markerHeight", "markerUnits", "markerWidth", "maskContentUnits", "maskUnits",
  "numOctaves", "pathLength", "patternContentUnits", "patternTransform", "patternUnits", "pointsAtX",
  "pointsAtY", "pointsAtZ", "preserveAlpha", "preserveAspectRatio", "primitiveUnits", "refX", "refY",
  "repeatCount", "repeatDur", "requiredExtensions", "requiredFeatures", "specularConstant",
  "specularExponent", "spreadMethod", "startOffset", "stdDeviation", "stitchTiles", "surfaceScale",
  "systemLanguage", "tableValues", "targetX", "targetY", "textLength", "viewBox", "viewTarget",
  "xChannelSelector", "yChannelSelector", "zoomAndPan",
]);
// Elements that only exist in SVG (names shared with HTML, like title/style/a, are left out).
const SVG_ELEMENTS = new Set([
  "svg", "g", "defs", "symbol", "use", "image", "path", "rect", "circle", "ellipse", "line", "polyline",
  "polygon", "text", "tspan", "textPath", "marker", "pattern", "clipPath", "mask", "linearGradient",
  "radialGradient", "stop", "filter", "animate", "animateMotion", "animateTransform", "set", "desc",
  "metadata", "switch", "foreignObject", "view", ...SVG_TAG_CASE.values(),
]);
function canonicalTag(tag) {
  const m = tag.match(/^<([a-zA-Z][^\s\/>]*)([\s\S]*?)(\/?)>$/);
  if (!m) return null;
  const lower = m[1].toLowerCase();
  const name = SVG_TAG_CASE.get(lower) || lower;
  const svg = SVG_ELEMENTS.has(name);
  const attrs = [];
  for (const a of m[2].matchAll(ATTR_RE)) {
    const value = a[2] ?? a[3] ?? a[4] ?? "";
    const attrLower = a[1].toLowerCase();
    const attrName = (svg && SVG_ATTR_CASE.get(attrLower)) || attrLower;
    attrs.push(" " + attrName + '="' + escapeAttr(decodeEntities(value)) + '"');
  }
  return "<" + name + attrs.join("") + m[3] + ">";
}
function collectOriginals(text) {
  const tags = new Map();
  for (const tag of text.match(TAG_RE) || []) {
    const canon = canonicalTag(tag);
    if (canon && canon !== tag && !tags.has(canon)) tags.set(canon, tag);
  }
  // Which SVG leaves the file writes as <path …/> rather than <path …></path>,
  // keyed by the canonical open tag the browser will produce for them.
  const selfClosing = new Set();
  for (const m of text.matchAll(SVG_SELF_CLOSED)) {
    const canon = canonicalTag("<" + m[1] + m[2] + "/>");
    if (canon) selfClosing.add(canon);
  }
  // Text runs whose browser form differs from the file: entities, and raw
  // non-breaking spaces (which browsers write back as &nbsp;).
  const texts = new Map();
  for (const m of text.matchAll(/>([^<]*[& ][^<]*)</g)) {
    const run = m[1];
    const canon = escapeText(decodeEntities(run));
    if (canon !== run && !texts.has(canon)) texts.set(canon, run);
  }
  return { tags, texts, selfClosing };
}
function restoreOriginals(out, meta) {
  if (meta.tags?.size)
    out = out.replace(TAG_RE, (tag) => meta.tags.get(tag) ?? tag);
  if (meta.texts?.size)
    out = out.replace(
      />([^<]+)</g,
      (m, run) => ">" + (meta.texts.get(run) ?? run) + "<",
    );
  return out;
}

/* ------------------------------------------------------------------ sections */
export function sectionElements(doc) {
  return [...doc.body.children].filter(
    (el) => el.tagName.toLowerCase() === "section",
  );
}
const collapse = (s) => s.replace(/\s+/g, " ").trim();
export function sectionSummary(el, index) {
  const heading = el.querySelector("h1, h2, h3");
  const title =
    (heading && collapse(heading.textContent)) ||
    (el.id && "#" + el.id) ||
    (el.querySelector("blockquote, p") && collapse(el.querySelector("blockquote, p").textContent).slice(0, 18)) ||
    "區塊 " + (index + 1);
  const kind = ["hero", "page-hero", "directory", "page-sign"].some((c) => el.classList.contains(c))
      ? "主視覺"
      : el.querySelector("form")
        ? "表單"
        : "內容";
  return {
    index,
    id: el.id || "",
    title: title.slice(0, 40),
    kind,
    className: el.className,
  };
}
export function listSections(doc) {
  return sectionElements(doc).map(sectionSummary);
}

// A section travels with the comment banner that introduces it (comments and
// whitespace immediately before it, up to the previous element).
function leadingNodes(section) {
  const nodes = [];
  let n = section.previousSibling;
  while (n && (n.nodeType === 8 || (n.nodeType === 3 && !n.nodeValue.trim()))) {
    nodes.unshift(n);
    n = n.previousSibling;
  }
  while (nodes.length && nodes[0].nodeType === 3) nodes.shift();
  return nodes;
}
const unitOf = (section) => [...leadingNodes(section), section];

// Moves a section to another slot while leaving dividers and other siblings
// in place, so the alternating "section / divider" rhythm survives.
export function moveSection(doc, from, to) {
  const sections = sectionElements(doc);
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= sections.length ||
    to >= sections.length
  )
    return false;
  const units = sections.map(unitOf);
  const slots = units.map((unit) => {
    const marker = doc.createComment("labsite-slot");
    unit[0].before(marker);
    unit.forEach((n) => n.remove());
    return marker;
  });
  const order = units.slice();
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  slots.forEach((marker, i) => {
    marker.replaceWith(...order[i]);
  });
  return true;
}
function isDivider(node) {
  return (
    !!node &&
    node.nodeType === 1 &&
    node.tagName.toLowerCase() !== "section" &&
    /divider/.test(node.getAttribute("class") || "")
  );
}
function nextMeaningful(node) {
  let n = node.nextSibling;
  while (n && n.nodeType === 3 && !n.nodeValue.trim()) n = n.nextSibling;
  return n;
}
function prevMeaningful(node) {
  let n = node.previousSibling;
  while (n && (n.nodeType === 8 || (n.nodeType === 3 && !n.nodeValue.trim())))
    n = n.previousSibling;
  return n;
}
function removeWithWhitespace(node) {
  const ws = node.previousSibling;
  if (ws && ws.nodeType === 3 && !ws.nodeValue.trim()) ws.remove();
  node.remove();
}
export function removeSection(doc, index) {
  const sections = sectionElements(doc);
  const el = sections[index];
  if (!el || sections.length === 1) return false;
  const after = nextMeaningful(el);
  const before = prevMeaningful(el);
  if (isDivider(after)) removeWithWhitespace(after);
  else if (isDivider(before)) removeWithWhitespace(before);
  for (const n of leadingNodes(el)) removeWithWhitespace(n);
  removeWithWhitespace(el);
  return true;
}
export function duplicateSection(doc, index) {
  const sections = sectionElements(doc);
  const el = sections[index];
  if (!el || sections.length >= 60) return false;
  const copy = el.cloneNode(true);
  copy.removeAttribute("id");
  copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  const gap =
    el.previousSibling && el.previousSibling.nodeType === 3
      ? el.previousSibling.nodeValue
      : "\n";
  // Banner comments (and the whitespace between them) are cloned with the copy.
  const banner = leadingNodes(el).map((n) => n.cloneNode(true));
  const after = nextMeaningful(el);
  const anchor = isDivider(after) ? after : el;
  const divider = isDivider(after)
    ? after.cloneNode(true)
    : Object.assign(doc.createElement("div"), { className: "ecg-divider" });
  const block = banner.length ? [doc.createTextNode(gap), ...banner, doc.createTextNode(gap), copy] : [doc.createTextNode(gap), copy];
  if (isDivider(after)) anchor.after(...block, doc.createTextNode(gap), divider);
  else anchor.after(doc.createTextNode(gap), divider, ...block);
  return true;
}

/* ------------------------------------------------------- library sections */
// A library snippet is one <section> (optionally preceded by comment banners)
// written as if its page sat at the site root. Inserting it into en/x.html
// prefixes asset references with ../; links to other pages stay as written,
// because every language folder has its own copy of each page.
const EXTERNAL_REF = /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i;
const PAGE_REF = /(?:\.html?|\/)(?:[?#].*)?$/i;
export function rebaseRefs(root, pagePath = "") {
  const depth = (String(pagePath).match(/\//g) || []).length;
  if (!depth) return;
  const prefix = "../".repeat(depth);
  const fix = (v) => (!v || EXTERNAL_REF.test(v) || v.startsWith("..") ? v : prefix + v);
  for (const el of [root, ...root.querySelectorAll("[src], [href], [srcset], [poster]")]) {
    for (const name of ["src", "poster"]) if (el.hasAttribute(name)) el.setAttribute(name, fix(el.getAttribute(name)));
    if (el.hasAttribute("href")) {
      const v = el.getAttribute("href");
      if (!PAGE_REF.test(v)) el.setAttribute("href", fix(v));
    }
    if (el.hasAttribute("srcset"))
      el.setAttribute(
        "srcset",
        el
          .getAttribute("srcset")
          .split(",")
          .map((c) => c.trim().replace(/^\S+/, fix))
          .join(", "),
      );
  }
}

// Parses a snippet inside `doc` and returns its banner comments and section,
// or null when the snippet is not exactly one <section>.
export function snippetParts(doc, html) {
  const holder = doc.createElement("div");
  holder.innerHTML = String(html).replace(/\r\n?/g, "\n").trim();
  const found = [...holder.children];
  if (found.length !== 1 || found[0].tagName.toLowerCase() !== "section") return null;
  const section = found[0];
  const banner = [...holder.childNodes].filter((n) => n.nodeType === 8 && n.nodeValue.trim());
  return { banner, section };
}

// Inserts a library snippet after section `afterIndex` (-1 = first on the
// page), keeping the page's own rhythm: the same whitespace as its other
// sections and, if the page separates sections with dividers, a copy of one.
// Ids that already exist on the page are dropped from the new section.
export function insertSection(doc, afterIndex, html, pagePath = "") {
  const sections = sectionElements(doc);
  if (sections.length >= 60 || afterIndex < -1 || afterIndex >= sections.length) return false;
  const parts = snippetParts(doc, html);
  if (!parts) return false;
  const { banner, section } = parts;
  const taken = new Set([...doc.querySelectorAll("[id]")].map((n) => n.id));
  for (const el of [section, ...section.querySelectorAll("[id]")]) if (el.id && taken.has(el.id)) el.removeAttribute("id");
  rebaseRefs(section, pagePath);
  const text = (s) => doc.createTextNode(s);
  if (!sections.length) {
    const before = [...doc.body.children].find((el) => ["footer", "script"].includes(el.tagName.toLowerCase()));
    const nodes = [text("\n  "), ...banner.flatMap((c) => [c, text("\n  ")]), section, text("\n")];
    if (before) before.before(...nodes);
    else doc.body.append(...nodes);
    return true;
  }
  const gap = gapBefore(sections[0]);
  const unit = [...banner.flatMap((c) => [c, text(gap)]), section];
  const sample = sections.map((s) => [nextMeaningful(s), prevMeaningful(s)]).flat().find(isDivider);
  const divider = () => (sample ? [text(gap), sample.cloneNode(true)] : []);
  if (afterIndex === -1) {
    unitOf(sections[0])[0].before(...unit, ...divider(), text(gap));
    return true;
  }
  const anchor = sections[afterIndex];
  const after = nextMeaningful(anchor);
  if (isDivider(after)) after.after(text(gap), ...unit, ...divider());
  else anchor.after(...divider(), text(gap), ...unit);
  return true;
}

// The section at `index` as a standalone snippet (banner comments included),
// with asset references made root-relative again.
export function sectionSnippet(doc, index, pagePath = "") {
  const el = sectionElements(doc)[index];
  if (!el) return null;
  const copy = el.cloneNode(true);
  const depth = (String(pagePath).match(/\//g) || []).length;
  if (depth) {
    const strip = (v) => (v && v.startsWith("../".repeat(depth)) ? v.slice(3 * depth) : v);
    for (const n of [copy, ...copy.querySelectorAll("[src], [href], [poster]")])
      for (const name of ["src", "href", "poster"]) if (n.hasAttribute(name)) n.setAttribute(name, strip(n.getAttribute(name)));
  }
  const comments = leadingNodes(el).filter((n) => n.nodeType === 8).map((n) => "<!--" + n.nodeValue + "-->");
  return [...comments, copy.outerHTML].join("\n") + "\n";
}

/* -------------------------------------------------------------------- fields */
function childIndex(node) {
  return [...node.parentNode.childNodes].indexOf(node);
}
export function pathOf(node, root) {
  const path = [];
  let n = node;
  while (n && n !== root) {
    path.unshift(childIndex(n));
    n = n.parentNode;
  }
  return n === root ? path : null;
}
export function nodeAt(root, path) {
  let n = root;
  for (const i of path) n = n && n.childNodes[i];
  return n || null;
}
function describe(el) {
  const tag = el.tagName.toLowerCase();
  const cls = [...el.classList].find((c) => !/^(reveal|in|mono-en)$/.test(c));
  const hints = [
    ["chip", "標籤"],
    ["btn", "按鈕"],
    ["title", "標題"],
    ["label", "標籤文字"],
    ["desc", "說明"],
    ["role", "職稱"],
    ["name", "名稱"],
    ["subtitle", "副標"],
    ["eyebrow", "眉標"],
  ];
  const hint = cls ? hints.find(([k]) => cls.includes(k))?.[1] : "";
  return hint || TAG_LABELS[tag] || tag;
}
// A photo slot that has no photo yet: a member card's round "avatar" showing
// an initial (<span class="avatar">游</span>). It is offered as an image
// field; putting a photo in turns the element into an <img> with the same
// classes, which these sites already style (img.avatar { object-fit: cover }).
const PHOTO_SLOT = /avatar|headshot|portrait/i;
export function isPhotoSlot(el) {
  if (!el || el.nodeType !== 1 || el.children.length) return false;
  const tag = el.tagName.toLowerCase();
  if (!["span", "div", "i", "b", "figure"].includes(tag)) return false;
  return [...el.classList].some((c) => PHOTO_SLOT.test(c)) && el.textContent.trim().length <= 3;
}
// "游明勳 照片": the nearest name or heading around a photo slot.
function photoAlt(el) {
  for (let up = el.parentElement, i = 0; up && i < 4; up = up.parentElement, i++) {
    const named = [...up.querySelectorAll("[class*=name], h3, h4, h2")].find((n) => n !== el && n.textContent.trim());
    if (named) return collapse(named.textContent) + " 照片";
  }
  return (el.textContent.trim() || "成員") + " 照片";
}

// A heading whose accent words sit in plain inline elements, like
// <h2>讓<em>智慧醫療</em>走進現場</h2>, is edited as one field where the
// accent words are written between 【】. → the run of text and accent nodes,
// or null when the heading has other markup the field could not keep.
const RICH_HEADINGS = new Set(["h1", "h2", "h3", "h4"]);
const ACCENT_TAGS = new Set(["span", "em", "strong", "mark", "b", "i", "u"]);
const isAccent = (n) => n.nodeType === 1 && ACCENT_TAGS.has(n.tagName.toLowerCase()) && !n.children.length;
function richRun(el) {
  if (!RICH_HEADINGS.has(el.tagName.toLowerCase())) return null;
  const nodes = [...el.childNodes];
  if (!nodes.filter(isAccent).length) return null;
  const hasText = (n) => (n.nodeType === 3 || isAccent(n)) && n.textContent.trim();
  for (const n of nodes) if (n.nodeType === 1 && !isAccent(n) && (n.textContent.trim() || n.querySelector?.("img"))) return null;
  const inRun = nodes.map((n) => n.nodeType === 3 || isAccent(n));
  const firstText = nodes.findIndex(hasText);
  if (firstText < 0) return null;
  let first = firstText;
  while (first > 0 && inRun[first - 1] && nodes[first - 1].nodeType === 1) first--;
  let last = nodes.findLastIndex(hasText);
  while (last < nodes.length - 1 && inRun[last + 1] && nodes[last + 1].nodeType === 1) last++;
  for (let i = first; i <= last; i++) if (!inRun[i]) return null;
  const run = nodes.slice(first, last + 1);
  const marks = run.filter(isAccent);
  if (!marks.length || (run.filter(hasText).length < 2 && !marks.some((m) => !m.textContent.trim()))) return null;
  return { nodes, first, last, marks };
}
const richValue = ({ nodes, first, last }) =>
  collapse(
    nodes
      .slice(first, last + 1)
      .map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent.trim() ? "【" + n.textContent + "】" : ""))
      .join(""),
  );
// Writes "讓【智慧醫療】走進現場" back: text between 【】 goes into copies of the
// heading's accent elements, in order; empty accents (decorative) are kept.
function setRichText(el, value) {
  const run = richRun(el);
  if (!run) return false;
  const { nodes, first, last, marks } = run;
  const doc = el.ownerDocument;
  const lead = nodes[first].nodeType === 3 ? nodes[first].nodeValue.match(/^\s*/)[0] : "";
  const trail = nodes[last].nodeType === 3 ? nodes[last].nodeValue.match(/\s*$/)[0] : "";
  const out = [];
  let used = 0;
  for (const part of value.split(/(【[^【】]*】)/)) {
    const m = part.match(/^【([^【】]*)】$/);
    if (m) {
      if (!m[1].trim()) continue;
      const mark = marks[Math.min(used++, marks.length - 1)].cloneNode(false);
      mark.textContent = m[1];
      out.push(mark);
    } else if (part) out.push(doc.createTextNode(part));
  }
  for (const mark of marks.slice(used)) out.push(mark.cloneNode(false));
  if (lead) out[0]?.nodeType === 3 ? (out[0].nodeValue = lead + out[0].nodeValue) : out.unshift(doc.createTextNode(lead));
  if (trail) out.at(-1)?.nodeType === 3 ? (out.at(-1).nodeValue += trail) : out.push(doc.createTextNode(trail));
  const after = nodes[last].nextSibling;
  for (const n of nodes.slice(first, last + 1)) n.remove();
  for (const n of out) el.insertBefore(n, after);
  return true;
}

// Walks an element and returns editable leaves: text nodes, images and links.
// Paths are relative to `section` so they stay valid after re-parsing.
export function collectFields(root, section = root) {
  const fields = [];
  const walk = (el, context) => {
    const tag = el.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;
    const run = richRun(el);
    if (run) {
      fields.push({
        kind: "text",
        rich: true,
        path: pathOf(el, section),
        elementPath: pathOf(el, section),
        label: (context ? context + " › " : "") + describe(el),
        tag,
        value: richValue(run),
        long: richValue(run).length > 22,
      });
      return;
    }
    if (tag === "img") {
      fields.push({
        kind: "image",
        path: pathOf(el, section),
        elementPath: pathOf(el, section),
        label: (context ? context + " › " : "") + "圖片",
        src: el.getAttribute("src") || "",
        alt: el.getAttribute("alt") || "",
      });
      return;
    }
    if (el.classList?.contains("ls-embed")) {
      // A video or map block: one field for the address (the iframe itself is never walked).
      const frame = el.querySelector("iframe");
      if (frame)
        fields.push({
          kind: "embed",
          path: pathOf(frame, section),
          elementPath: pathOf(el, section),
          label: (context ? context + " › " : "") + (el.classList.contains("ls-embed--map") ? "地圖" : "影片"),
          embed: el.classList.contains("ls-embed--map") ? "map" : "video",
          src: frame.getAttribute("src") || "",
          title: frame.getAttribute("title") || "",
        });
      return;
    }
    if (isPhotoSlot(el)) {
      fields.push({
        kind: "image",
        slot: true,
        path: pathOf(el, section),
        elementPath: pathOf(el, section),
        label: (context ? context + " › " : "") + "照片",
        src: "",
        alt: "",
        initial: el.textContent.trim(),
      });
      return;
    }
    const label = describe(el);
    const childEls = [...el.children];
    const hasBlockChild = childEls.some(
      (c) =>
        !INLINE_TAGS.has(c.tagName.toLowerCase()) &&
        !SKIP_TAGS.has(c.tagName.toLowerCase()),
    );
    if (tag === "a") {
      fields.push({
        kind: "link",
        path: pathOf(el, section),
        elementPath: pathOf(el, section),
        label: (context ? context + " › " : "") + label + "網址",
        href: el.getAttribute("href") || "",
        fx: ((el.getAttribute("class") || "").match(/(?:^|\s)ls-fx-([a-z]+)/) || [])[1] || "",
      });
    }
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        if (!node.nodeValue.trim()) continue;
        const m = node.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
        fields.push({
          kind: "text",
          path: pathOf(node, section),
          elementPath: pathOf(el, section),
          label: (context ? context + " › " : "") + label,
          tag,
          value: collapse(m[2]),
          long:
            m[2].length > 60 ||
            ["p", "blockquote", "li", "dd"].includes(tag),
        });
      } else if (node.nodeType === 1) {
        const childTag = node.tagName.toLowerCase();
        walk(node, INLINE_TAGS.has(childTag) ? label : hasBlockChild ? "" : context);
      }
    }
  };
  walk(root, "");
  return fields;
}
export function setText(section, path, value) {
  const node = nodeAt(section, path);
  if (node?.nodeType === 1) return setRichText(node, value);
  if (!node || node.nodeType !== 3) return false;
  const m = node.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
  node.nodeValue = m[1] + value + m[3];
  return true;
}
// Text typed straight into the preview: changes are [path from the element,
// value when editing began, value now] for every text node under the element.
// A node is only written when the page still holds the value the preview
// started from (or already the new one); each node keeps its own leading and
// trailing whitespace, so indentation in the file does not change. A typed
// no-break space becomes a plain space unless the text already had one.
export function applyInlineText(section, elementPath, changes) {
  let changed = false;
  for (const [rel, before, after] of changes || []) {
    if (!Array.isArray(rel) || typeof before !== "string" || typeof after !== "string") continue;
    const node = nodeAt(section, [...elementPath, ...rel]);
    if (!node || node.nodeType !== 3) continue;
    const now = collapse(node.nodeValue);
    if (now !== collapse(before) && now !== collapse(after)) continue;
    const text = before.includes(" ") ? after : after.replace(/ /g, " ");
    const middle = text.match(/^\s*([\s\S]*?)\s*$/)[1];
    const m = node.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const next = m[2] === "" && !middle ? node.nodeValue : m[1] + middle + m[3];
    if (next !== node.nodeValue) {
      node.nodeValue = next;
      changed = true;
    }
  }
  return changed;
}
export function setAttribute(section, path, name, value) {
  const el = nodeAt(section, path);
  if (!el || el.nodeType !== 1) return false;
  const albumSetting = ["data-album", "data-layout"].includes(name) && el.classList?.contains("ls-album");
  if (!["src", "alt", "href", "title"].includes(name) && !albumSetting) return false;
  // An iframe may only ever point at an allowed video or map embed.
  if (el.tagName.toLowerCase() === "iframe" && name === "src" && !isAllowedEmbed(value)) return false;
  if (name === "src" && isPhotoSlot(el)) {
    const img = el.ownerDocument.createElement("img");
    for (const a of [...el.attributes]) img.setAttribute(a.name, a.value);
    img.setAttribute("src", value);
    img.setAttribute("alt", photoAlt(el));
    el.replaceWith(img);
    return true;
  }
  el.setAttribute(name, value);
  if (name === "href" && value && el.matches("a.pub__link")) el.removeAttribute("hidden");
  return true;
}

/* --------------------------------------------------------------- item lists */
// A "list" is any element whose element children (two or more, or one inside
// a grid/list/chips container) share the same tag and class. That covers
// member cards, research cards, publication <li>s, table rows, chips and
// bullet lists without site-specific rules.
const itemKey = (el) =>
  el.tagName.toLowerCase() +
  "|" +
  [...el.classList]
    .filter((c) => !/^(reveal|in)$/.test(c))
    .sort()
    .join(" ");
const LIST_HINTS = [
  ["member", "成員"],
  ["area", "研究領域"],
  ["focus", "重點卡片"],
  ["pub", "文獻"],
  ["chip", "標籤"],
  ["project", "計畫"],
  ["news", "消息"],
  ["gallery", "照片"],
  ["award", "得獎"],
  ["block", "資訊區"],
  ["zone", "導引色帶"],
  ["alumn", "畢業成員"],
  ["photo", "照片"],
  ["contact", "聯絡資訊"],
  ["tag", "標籤"],
  ["col", "資料欄"],
  ["stat", "成果數字"],
  ["milestone", "大事記"],
];
function listLabel(container, item) {
  const cls = (item.getAttribute("class") || "") + " " + (container.getAttribute("class") || "");
  const hint = LIST_HINTS.find(([k]) => cls.includes(k))?.[1];
  if (hint) return hint;
  const tag = item.tagName.toLowerCase();
  return tag === "tr" ? "表格列" : tag === "li" ? "條列項目" : tag === "p" ? "段落" : "項目";
}
function isList(el) {
  // Table cells are columns of one row, never repeatable items.
  if (el.tagName.toLowerCase() === "tr") return false;
  const kids = [...el.children].filter((c) => !SKIP_TAGS.has(c.tagName.toLowerCase()));
  if (!kids.length || kids.length !== el.children.length) return false;
  if (kids.length === 1)
    return (
      ["ul", "ol", "tbody"].includes(el.tagName.toLowerCase()) ||
      /(grid|list|chips|items|cards)/.test(el.getAttribute("class") || "")
    );
  const key = itemKey(kids[0]);
  return kids.every((c) => itemKey(c) === key);
}
const NUMBER_RE = /^\d+[.．、)]?$/;
function numberedNode(item) {
  const first = item.querySelector("*") || item;
  const text = first.textContent.trim();
  return NUMBER_RE.test(text) ? first : null;
}
// A numbered list counts 1, 2, 3… (or on from its start attribute). A first
// element that merely holds a number, like a year, is not a list number.
function isNumberedList(container) {
  const nodes = [...container.children].map(numberedNode);
  if (!nodes.length || nodes.some((n) => !n)) return false;
  const nums = nodes.map((n) => Number.parseInt(n.textContent, 10));
  const start = container.hasAttribute("start") ? Number.parseInt(container.getAttribute("start"), 10) : 1;
  return nums[0] === start && nums.every((v, i) => i === 0 || v === nums[i - 1] + 1);
}
function itemTitle(item) {
  const h = item.querySelector("h1, h2, h3, h4, h5");
  let text = h ? h.textContent : "";
  if (!text.trim()) {
    const walker = [];
    (function collect(el) {
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.nodeValue.trim() && !NUMBER_RE.test(n.nodeValue.trim())) walker.push(n.nodeValue);
        else if (n.nodeType === 1 && !SKIP_TAGS.has(n.tagName.toLowerCase())) collect(n);
        if (walker.join("").length > 40) return;
      }
    })(item);
    text = walker.join(" ");
  }
  return collapse(text).slice(0, 36) || "（空白）";
}
export function listSummary(container, section) {
  const items = [...container.children];
  return {
    path: pathOf(container, section),
    label: listLabel(container, items[0]),
    numbered: isNumberedList(container),
    items: items.map((it) => ({ path: pathOf(it, section), title: itemTitle(it) })),
  };
}
// Describes an element as its own fields plus the lists directly inside it;
// fields inside a list item belong to that item (see describeItem).
export function describeNode(root, section = root) {
  const lists = [];
  const listContainers = new Set();
  (function find(el) {
    for (const child of el.children) {
      if (SKIP_TAGS.has(child.tagName.toLowerCase())) continue;
      if (isList(child)) {
        lists.push(listSummary(child, section));
        listContainers.add(child);
      } else find(child);
    }
  })(root);
  const inside = (path) =>
    [...listContainers].some((c) => {
      const cp = pathOf(c, section);
      return cp.length <= path.length && cp.every((v, i) => v === path[i]);
    });
  const fields = collectFields(root, section).filter((f) => !inside(f.elementPath));
  return { fields, lists };
}
export const describeItem = (section, itemPath) => describeNode(nodeAt(section, itemPath), section);

// Numbers a list's items again. A list that continues an earlier one
// (<ol start="23">) keeps counting from its start, and the numbered lists
// after this one that carry a start attribute follow along. Callers check
// isNumberedList before they change the list.
function renumberFrom(container, first) {
  [...container.children].forEach((it, i) => {
    const node = numberedNode(it);
    if (!node) return;
    const suffix = node.textContent.trim().match(/[.．、)]?$/)[0];
    node.textContent = String(first + i) + suffix;
  });
  return first + container.children.length;
}
function renumber(container) {
  const start = container.hasAttribute("start") ? Number.parseInt(container.getAttribute("start"), 10) : NaN;
  let next = renumberFrom(container, Number.isFinite(start) ? start : 1);
  for (let el = container.nextElementSibling; el; el = el.nextElementSibling) {
    if (el.tagName !== container.tagName || !el.hasAttribute("start") || !isNumberedList(el)) continue;
    el.setAttribute("start", String(next));
    next = renumberFrom(el, next);
  }
}
function gapBefore(node) {
  const prev = node.previousSibling;
  return prev && prev.nodeType === 3 && !prev.nodeValue.trim() ? prev.nodeValue : "\n";
}
export function addItem(section, containerPath, afterIndex = -1) {
  const container = nodeAt(section, containerPath);
  if (!container || container.nodeType !== 1 || !container.children.length) return false;
  const items = [...container.children];
  const template = items[afterIndex >= 0 && afterIndex < items.length ? afterIndex : items.length - 1];
  const numbered = isNumberedList(container);
  const copy = template.cloneNode(true);
  copy.removeAttribute("data-ls-paper");
  copy.removeAttribute("id");
  copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  template.after(section.ownerDocument.createTextNode(gapBefore(template)), copy);
  if (numbered) renumber(container);
  return true;
}
// A copy of the first item placed at the top of the list, filled in by
// `fill(copy)` before the list is numbered again. Newest-first lists
// (publications, news) take new entries here.
export function addItemAtTop(section, containerPath, fill) {
  const container = nodeAt(section, containerPath);
  const first = container?.nodeType === 1 ? container.children[0] : null;
  if (!first) return false;
  const numbered = isNumberedList(container);
  const copy = first.cloneNode(true);
  copy.removeAttribute("data-ls-paper");
  copy.removeAttribute("id");
  copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  if (fill && fill(copy) === false) return false;
  // Between the copy and the old first item goes the same gap that separates items.
  const second = container.children[1];
  first.before(copy, section.ownerDocument.createTextNode(second ? gapBefore(second) : gapBefore(first)));
  if (numbered) renumber(container);
  return true;
}
export function removeItem(section, containerPath, index) {
  const container = nodeAt(section, containerPath);
  const item = container?.children[index];
  if (!item || container.children.length === 1) return false;
  const numbered = isNumberedList(container);
  removeWithWhitespace(item);
  if (numbered) renumber(container);
  return true;
}
export function moveItem(section, containerPath, from, to) {
  const container = nodeAt(section, containerPath);
  if (!container) return false;
  const items = [...container.children];
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return false;
  const numbered = isNumberedList(container);
  const doc = section.ownerDocument;
  const slots = items.map((el) => {
    const marker = doc.createComment("labsite-item");
    el.replaceWith(marker);
    return marker;
  });
  const order = items.slice();
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  slots.forEach((marker, i) => marker.replaceWith(order[i]));
  if (numbered) renumber(container);
  return true;
}

/* --------------------------------------------------------- language pairs */
// zh page ↔ en/ page. Structure signatures let the editor tell whether the
// two still line up (same sections, same fields in the same order).
export function pairOf(path, pages) {
  const other = path.startsWith("en/") ? path.slice(3) : "en/" + path;
  return pages.includes(other) ? other : null;
}
export function structureSignature(doc) {
  return sectionElements(doc)
    .map((s) => collectFields(s).map((f) => f.kind[0]).join(""))
    .join("|");
}
export function sectionSignature(section) {
  return collectFields(section).map((f) => f.kind[0]).join("");
}

/* ---------------------------------------------------------------- page head */
export function readHead(doc) {
  const q = (sel) => doc.head.querySelector(sel);
  return {
    title: q("title")?.textContent || "",
    description: q('meta[name="description"]')?.getAttribute("content") || "",
    image: q('meta[property="og:image"]')?.getAttribute("content") ?? null,
  };
}
export function writeHead(doc, { title, description, image }) {
  const q = (sel) => doc.head.querySelector(sel);
  if (typeof title === "string") {
    const t = q("title");
    if (t) t.textContent = title;
    for (const sel of [
      'meta[property="og:title"]',
      'meta[name="twitter:title"]',
    ]) {
      const m = q(sel);
      if (m) m.setAttribute("content", title);
    }
  }
  // Share image (LINE / Facebook previews): og:image and twitter:image.
  if (typeof image === "string") {
    let og = q('meta[property="og:image"]');
    if (!og) {
      og = doc.createElement("meta");
      og.setAttribute("property", "og:image");
      const anchor = q('meta[property="og:description"]') || q('meta[name="description"]') || q("title");
      if (anchor) anchor.after(doc.createTextNode("\n  "), og);
      else doc.head.append(og);
    }
    og.setAttribute("content", image);
    const tw = q('meta[name="twitter:image"]');
    if (tw) tw.setAttribute("content", image);
  }
  if (typeof description === "string") {
    for (const sel of [
      'meta[name="description"]',
      'meta[property="og:description"]',
      'meta[name="twitter:description"]',
    ]) {
      const m = q(sel);
      if (m) m.setAttribute("content", description);
    }
  }
}

/* ------------------------------------------------------------ convenience */
// Applies a mutation to an HTML string and returns the new string.
export function editHtml(html, mutate) {
  const page = parsePage(html);
  const changed = mutate(page.doc, page);
  return changed === false ? html : serializePage(page);
}

/* ----------------------------------------------------------------- motion */
// A section's entrance animation lives in data-motion on the <section>. Only
// these values are written; "" removes the attribute (follow the site style).
export const MOTIONS = ["fade", "rise", "slide", "stagger", "none"];
export function sectionMotion(doc, index) {
  return sectionElements(doc)[index]?.getAttribute("data-motion") || "";
}
export function setSectionMotion(doc, index, value) {
  const el = sectionElements(doc)[index];
  if (!el) return false;
  if (!value) {
    if (!el.hasAttribute("data-motion")) return false;
    el.removeAttribute("data-motion");
    return true;
  }
  if (!MOTIONS.includes(value) || el.getAttribute("data-motion") === value) return false;
  el.setAttribute("data-motion", value);
  return true;
}

// 按鈕動態: one ls-fx-* class on a button or link ("" removes it).
export function setButtonFx(section, path, fx) {
  const el = nodeAt(section, path);
  if (!el || el.nodeType !== 1) return false;
  const kept = (el.getAttribute("class") || "").split(/\s+/).filter((c) => c && !/^ls-fx-/.test(c));
  if (fx) kept.push("ls-fx-" + fx);
  if (kept.length) el.setAttribute("class", kept.join(" "));
  else el.removeAttribute("class");
  return true;
}
