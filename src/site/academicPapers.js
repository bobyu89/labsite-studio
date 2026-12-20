// The visible publication fields ARE the record. A shared key survives edits
// to titles, sorting and exports. No index-based pairing of translations.
import { parsePage, editHtml, pathOf, nodeAt, addItemAtTop } from "./page.js";
import { headingFor, publicationParts, publicationFields, PUBLICATION_PAGE } from "./quickAdd.js";
import { publicationEntries } from "./pubExport.js";
import { doiIn } from "./contentIndex.js";

const LIST = "section .pub-list";
const clean = (s) => String(s ?? "").trim().replace(/\s+/g, " ");
const doi = (s) => clean(s).replace(/^https?:\/\/(?:dx\.)?doi\.org\/|^doi:\s*/i, "");
const doiKey = (s) => /^10\.\d{4,9}\/[^\s]+$/i.test(doi(s)) ? doi(s).toLowerCase() : "";
const norm = (s) => clean(s).toLowerCase().normalize("NFKC");
const langOf = (path) => path.startsWith("en/") ? "en" : "zh";

function linkTo(input) {
  const text = input.trim();
  if (!text) return "";
  if (/[\s<>"\\\p{Cc}]/u.test(text)) throw new Error("連結不能含空白或特殊字元。");
  if (doiKey(text)) return "https://doi.org/" + doi(text);
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) throw new Error("請輸入 DOI 或完整的 https:// 網址。");
  const url = new URL(text);
  if (url.username || url.password) throw new Error("請移除網址中的帳號或密碼。");
  return text;
}

const sameList = (a, b) => a.path.replace(/^en\//, "") === b.path.replace(/^en\//, "") && a.type === b.type;
const sameAuthors = (a, b) => a.year && a.authors && a.year === b.year && norm(a.authors) === norm(b.authors);
// One pass, with an explicit ambiguity check on BOTH sides of a match.
function matchKey(row) {
  const id = row.key ? ["id", row.key] : doiKey(row.url) ? ["doi", doiKey(row.url)] :
    row.year && row.authors ? ["suggest", row.year, norm(row.authors)] : null;
  if (!id) return null;
  return JSON.stringify([row.group.path.replace(/^en\//, ""), row.group.type, ...id]);
}

export function academicPapers(pages, { includeCitations = true } = {}) {
  const rows = [], groups = [], citations = [], unsupported = new Set(), issues = [];
  for (const { path, html } of pages) {
    if (!html) continue;
    // Whole citations retain their original markup. Include them in search
    // and DOI checks, then navigate to the original section for editing.
    if (includeCitations && (PUBLICATION_PAGE.test(path) || html.includes("pub-list"))) {
      for (const list of publicationEntries(path, html)) {
        if (list.shape !== "citation") continue;
        for (const item of list.items) citations.push({
          path, section: list.section, heading: list.heading, text: item.text, year: item.year, doi: doiIn(item.text),
        });
      }
    }
    if (!html.includes("pub-list")) continue;
    const { doc } = parsePage(html);
    for (const el of doc.querySelectorAll(LIST)) {
      const lang = langOf(path);
      const type = el.classList.contains("pub-list--featured") ? "featured" : "recent";
      const group = { path, lang, type, at: pathOf(el, doc.body), title: headingFor(el, el.closest("section")) };
      const items = Array.from(el.children, (item, index) => {
        const fields = publicationFields(item);
        return fields && { ...fields, group, index };
      });
      if (!items.length || items.some((x) => !x)) {
        if (items.some(Boolean) || !citations.some((c) => c.path === path)) unsupported.add(path);
        continue;
      }
      rows.push(...items);
      groups.push(group);
    }
  }
  const papers = [], seen = new Set(), matches = new Map();
  for (const row of rows) {
    const key = matchKey(row);
    if (!key) continue;
    if (!matches.has(key)) matches.set(key, []);
    matches.get(key).push(row);
  }
  for (const row of rows) {
    if (seen.has(row)) continue;
    const options = matches.get(matchKey(row)) || [];
    const other = options.length === 2 && options.find((x) => x.group.lang !== row.group.lang);
    const record = { [row.group.lang]: row, primary: row };
    if (other) {
      seen.add(other);
      record[other.group.lang] = other;
      record.suggested = !row.key && !doiKey(row.url);
      if (row.year !== other.year || row.url !== other.url || row.authors !== other.authors) {
        record.conflict = true;
        issues.push({ path: row.group.path, reason: "請核對兩種語言的年份、作者與連結 · " + row.title.slice(0, 42) });
      }
    } else if ((row.key && groups.some((g) => g.lang !== row.group.lang && sameList(g, row.group))) ||
               ((row.key || doiKey(row.url)) && options.length > 1)) {
      issues.push({ path: row.group.path, reason: "無法辨認唯一的對照論文 · " + row.title.slice(0, 42) });
    }
    papers.push(record);
  }
  const destinations = groups.map((group) => {
    const matches = groups.filter((other) => group.lang !== other.lang && sameList(group, other));
    const paired = matches.length === 1 && groups.filter((other) => group.lang === other.lang && sameList(group, other)).length === 1;
    if (paired && group.lang === "en") return null;
    return { primary: group, [group.lang]: group, ...(paired && { [matches[0].lang]: matches[0] }) };
  }).filter(Boolean);
  return { papers, destinations, citations, issues, unsupported: [...unsupported] };
}

export function paperFields(paper) {
  const first = paper?.zh || paper?.en;
  return {
    year: first?.year || "", authors: first?.authors || "", url: first?.url || "",
    zh: { title: paper?.zh?.title || "", venue: paper?.zh?.venue || "" },
    en: { title: paper?.en?.title || "", venue: paper?.en?.venue || "" },
  };
}

function applyFields(item, values, key) {
  const fields = publicationParts(item);
  if (!fields) throw new Error("論文格式已變更，請重新開啟學術資料中心。");
  for (const name of ["year", "title", "authors", "venue"]) {
    if (clean(fields[name].textContent) !== values[name]) fields[name].textContent = values[name];
  }
  if (values.url) {
    fields.link.setAttribute("href", values.url);
    fields.link.removeAttribute("hidden");
  } else {
    fields.link.removeAttribute("href");
    fields.link.setAttribute("hidden", "hidden");
  }
  if (key) item.setAttribute("data-ls-paper", key);
  return true;
}

// For the isolated live frame only. Incomplete input can be displayed without
// manufacturing a record ID or relaxing planPaper's checks on actual writes.
export function previewPaper(html, group, row, fields) {
  let url = "";
  try { url = linkTo(fields.url); } catch { /* Still typing a DOI or address. */ }
  const values = {
    year: fields.year.trim(), authors: clean(fields.authors), url,
    title: clean(fields[group.lang].title), venue: clean(fields[group.lang].venue),
  };
  return editHtml(html, (doc) => {
    const list = nodeAt(doc.body, group.at);
    if (!list?.matches?.(LIST)) throw new Error("找不到論文清單。");
    if (row) return applyFields(list.children[row.index], values);
    return addItemAtTop(doc.body, group.at, (item) => applyFields(item, values));
  });
}

const summary = (row) => [row.year, row.title, row.authors, row.venue, row.url].filter(Boolean).join(" · ");

// A destination is either an existing record's group(s) or a new matched list.
// Construct every after-image before the caller changes even one draft.
export function planPaper(pages, catalog, { paper, destination, fields, confirmed = false }) {
  if (!paper && !destination) throw new Error("請選擇要加入的清單。");
  if (paper?.suggested && !confirmed) throw new Error("請先確認作者與年份相符的兩筆是同一篇論文。");
  const year = fields.year.trim(), authors = clean(fields.authors);
  if (!/^(19|20|21)\d{2}$/.test(year)) throw new Error("請輸入四位數西元年份。");
  if (!authors) throw new Error("請填寫作者。");
  const url = linkTo(fields.url);
  const identifier = doiKey(url);
  if (identifier && catalog.citations.some((c) => doiKey(c.doi) === identifier)) throw new Error("引用清單已有相同 DOI 的論文，請先核對原紀錄。");
  const target = paper || destination;
  const key = paper?.primary.key || (target.zh && target.en ? crypto.randomUUID() : "");
  const updates = [];
  for (const lang of ["zh", "en"]) {
    const row = paper?.[lang];
    const group = paper ? row?.group : destination[lang];
    if (!group) continue;
    const title = clean(fields[lang].title), venue = clean(fields[lang].venue);
    if (!title || !venue) throw new Error("請填寫" + (lang === "zh" ? "中文" : "英文") + "頁的論文標題與出處。");
    const values = { year, authors, url, title, venue };
    if (row && Object.keys(values).every((k) => values[k] === row[k])) continue;
    const exists = catalog.papers.some((other) => [other.zh, other.en].some((x) => x && x !== paper?.zh && x !== paper?.en && (
      (identifier && identifier === doiKey(x.url)) || (norm(x.title) === norm(title) && sameAuthors(values, x))
    )));
    if (exists) throw new Error("已有相同 DOI 或同名、同年、同作者的論文，請先核對原紀錄。");
    const { path } = group;
    const before = pages.find((p) => p.path === path)?.html;
    updates.push({ path, before, group, row, values, changes: [{ label: group.title, before: row ? summary(row) : "", after: summary(values) }] });
  }
  // Confirming a suggested pair is itself a change. The text of either
  // unchanged translation must remain byte-for-byte the same.
  if (!updates.length && !(paper?.suggested && confirmed)) return [];
  for (const lang of ["zh", "en"]) {
    const row = paper?.[lang];
    if (!row || !key || row.key || updates.some((u) => u.row === row)) continue;
    const path = row.group.path;
    updates.push({ path, before: pages.find((p) => p.path === path)?.html, row, group: row.group, values: row,
      changes: [{ label: row.group.title, before: summary(row), after: summary(row), paired: true }] });
  }
  return updates.map(({ path, before, group, row, values, changes }) => {
    if (!before) throw new Error("原頁已變更，請重新整理。");
    const after = editHtml(before, (doc) => {
      const list = nodeAt(doc.body, group.at);
      if (!list?.matches?.(LIST)) throw new Error("找不到目標清單，請重新整理。");
      if (!row) return addItemAtTop(doc.body, group.at, (item) => applyFields(item, values, key));
      const item = list.children[row.index];
      const current = publicationFields(item);
      if (!current || Object.keys(current).some((k) => current[k] !== row[k])) throw new Error("原論文已變更，請重新整理。");
      if (changes[0].paired) item.setAttribute("data-ls-paper", key);
      else applyFields(item, values, key);
    });
    if (after === before) throw new Error("無法更新論文清單，請重新整理。");
    // Identify the row in both versions without putting preview markup in the site.
    changes[0].target = { at: group.at, row: row?.index ?? 0 };
    return { path, before, after, changes };
  });
}
