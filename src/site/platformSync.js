// 研究平台同步: the lab's research platform (lab-platform) keeps the teacher's
// publications, students (only those who agreed to be shown) and profile.
// This turns that data (SiteData, see cloud/src/platform.js) into edits of the
// site's own pages, the way a person would make them in the editor:
//
//   論文   platform papers missing from the site go into the matching list
//          (journal / conference, the Chinese list for Chinese papers), on the
//          Chinese and the English page, formatted like the entries already
//          there; or into a publication data file (data/*.json) when the site
//          renders its list from one. A complete result can withdraw a uniquely
//          identified sync-owned entry. A paper is updated when the platform's
//          record changes; one the teacher deleted from the site stays deleted.
//   成員   current students into the members list, graduates into 畢業成員
//          (when the site has one). A person sync added and the platform no
//          longer returns (consent withdrawn) is removed — that removal is
//          the one change that also goes to the published site at once.
//   主持人 bio / 學歷 / 經歷 / 專長 / 聯絡 where the page has a block with that
//          heading next to the teacher's name. What has no place on the site
//          is reported as a suggestion (and kept in the lab profile).
//
// Pure: texts in, texts out, every page written back with safeEdit so only the
// edited lines change. `map` (settings platform-map:<siteId>) remembers what
// sync itself put where, so later runs only touch their own entries.
import { parsePage, sectionElements, describeNode, nodeAt, collectFields, addItem, addItemAtTop, removeItem, moveItem } from "./page.js";
import { publicationLists, addCitation, addFieldsItem, headingFor } from "./quickAdd.js";
import { fieldValuesFor } from "./cite.js";
import { siteIndex, isListed } from "./bibImport.js";
import { yearOf } from "./pubExport.js";
import { safeEdit } from "./remoteEdit.js";
import { pageLabel } from "./labels.js";
import { rememberEntry, knownPlaces, identify } from "./syncOwnership.js";

export const SYNC_ACTOR = "研究平台同步";
export const PUBLICATION_PAGE = /(^|\/)(publications?|conferences?|papers?|pubs)\.html?$/i;
export const MEMBERS_PAGE = /(^|\/)(members?|team|people|students?)\.html?$/i;
export const PUB_DATA_FILE = /^data\/[^/]+\.json$/i;

const collapse = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const squash = (t) =>
  String(t || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "");
const CJK = /[㐀-鿿]/;
const isEn = (path) => path.startsWith("en/");
const where = (path) => pageLabel(path) + (isEn(path) ? "（英文）" : "");

// A short stable fingerprint of a record (FNV-1a), to notice when the platform changed it.
export function sig(value) {
  const s = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/* ------------------------------------------------------------ the data */
const str = (v, max = 2000) => {
  const s = collapse(v).slice(0, max);
  return s || null;
};
const strList = (v, n = 40, max = 200) => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);
const periodList = (v) =>
  (Array.isArray(v) ? v : [])
    .map((x) => ({ period: str(x?.period, 40) || "", text: str(x?.text, 300), text_en: str(x?.text_en, 300) }))
    .filter((x) => x.text)
    .slice(0, 40);
const LEVELS = ["phd", "master", "undergrad", "other"];

// Whatever the platform sent → a SiteData with known fields only, or an error.
export function cleanSiteData(raw) {
  if (!raw || typeof raw !== "object") throw new Error("研究平台回傳的資料格式不對。");
  if (raw.version !== 1) throw new Error("研究平台的資料版本是 " + raw.version + "，LabSite 只認得版本 1。");
  const t = raw.teacher || {};
  const year = (v) => (Number.isInteger(v) && v > 1900 && v < 2200 ? v : null);
  return {
    version: 1,
    complete: !!raw.totals && Array.isArray(raw.publications) && raw.totals.publications===raw.publications.length &&
      Array.isArray(raw.members) && raw.totals.members===raw.members.length && raw.publications.length<=3000 && raw.members.length<=500,
    generated_at: str(raw.generated_at, 40),
    teacher: {
      name: str(t.name, 80) || "",
      name_en: str(t.name_en, 120),
      title: str(t.title, 120),
      title_en: str(t.title_en, 160),
      bio: str(t.bio, 3000),
      bio_en: str(t.bio_en, 4000),
      expertise: strList(t.expertise, 30, 60),
      expertise_en: strList(t.expertise_en, 30, 80),
      education: periodList(t.education),
      experience: periodList(t.experience),
      email_public: str(t.email_public, 200),
      phone: str(t.phone, 80),
      office: str(t.office, 160),
      orcid: str(t.orcid, 40),
    },
    publications: (Array.isArray(raw.publications) ? raw.publications : [])
      .slice(0, 3000)
      .map((p) => ({
        id: str(p?.id, 80),
        kind: str(p?.kind, 40) || "",
        kind_label: str(p?.kind_label, 40) || "",
        title: str(p?.title, 600),
        authors: str(p?.authors, 3000) || "",
        venue: str(p?.venue, 300),
        year: year(p?.year),
        volume: str(p?.volume, 20),
        issue: str(p?.issue, 20),
        pages: str(p?.pages, 40),
        doi: str(p?.doi, 200)?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "") || null,
        url: /^https?:\/\//i.test(String(p?.url || "")) ? str(p.url, 500) : null,
        status: p?.status === "accepted" ? "accepted" : "published",
        published_on: str(p?.published_on, 20),
      }))
      .filter((p) => p.id && p.title),
    members: (Array.isArray(raw.members) ? raw.members : [])
      .slice(0, 500)
      .map((m) => ({
        id: str(m?.id, 80),
        name: str(m?.name, 60),
        name_en: str(m?.name_en, 100),
        level: LEVELS.includes(m?.level) ? m.level : "other",
        level_label: str(m?.level_label, 40) || "",
        level_label_en: str(m?.level_label_en, 60) || "",
        research_direction: str(m?.research_direction, 300),
        research_direction_en: str(m?.research_direction_en, 400),
        joined_year: year(m?.joined_year),
        graduated_year: year(m?.graduated_year),
        current: m?.current !== false,
      }))
      .filter((m) => m.id && m.name),
  };
}

export const dataCounts = (data) => ({
  publications: data.publications.length,
  members: data.members.filter((m) => m.current).length,
  alumni: data.members.filter((m) => !m.current).length,
  // Parts of the teacher's profile the platform has: 簡介, 學歷, 經歷, 專長, 聯絡.
  profile: [data.teacher.bio, data.teacher.education.length, data.teacher.experience.length, data.teacher.expertise.length, data.teacher.email_public || data.teacher.phone || data.teacher.office].filter(Boolean).length,
});

/* ------------------------------------------------------- publications */
export function pubClass(p) {
  const k = (p.kind + " " + p.kind_label).toLowerCase();
  if (/conference|proceeding|poster|oral|presentation|abstract|研討會|會議|海報|口頭/.test(k)) return "conference";
  if (/journal|article|letter|review|期刊|論文/.test(k)) return "journal";
  return "other";
}
const zhPaper = (p) => CJK.test(p.title);

// "Sung CM, Lin CH, Ho YC" (PubMed) → "Sung, C. M., Lin, C. H., & Ho, Y. C." (APA);
// anything else is kept as the platform wrote it.
export function apaAuthors(s) {
  const raw = collapse(s);
  const parts = raw.split(/\s*,\s*/).filter(Boolean);
  const pubmed = /^([A-Z][A-Za-z'’-]+(?: [A-Z][A-Za-z'’-]+)*) ([A-Z]{1,3})$/;
  if (parts.length && parts.every((x) => pubmed.test(x))) {
    const names = parts.map((x) => {
      const m = x.match(pubmed);
      return `${m[1]}, ${m[2].split("").map((c) => c + ".").join(" ")}`;
    });
    return names.length > 1 ? names.slice(0, -1).join(", ") + ", & " + names[names.length - 1] : names[0];
  }
  return raw;
}

// One paper as a reference in the site's style: APA for English, 中文 APA for Chinese.
export function formatPub(p) {
  const zh = zhPaper(p);
  const authors = apaAuthors(p.authors);
  const url = p.doi ? "https://doi.org/" + p.doi : p.url || "";
  const vol = p.volume ? p.volume + (p.issue ? `(${p.issue})` : "") : "";
  if (zh) {
    const when = p.status === "accepted" && !p.year ? "印行中" : p.year || "無日期";
    const at = [p.venue, vol, p.pages].filter(Boolean).join("，");
    return { text: `${authors.replace(/,\s*/g, "、")}（${when}）．${p.title.replace(/[。．.]$/, "")}．${at}${at ? "。" : ""}`.replace(/．$/, "。"), journal: p.venue || "", url };
  }
  const when = p.status === "accepted" && !p.year ? "in press" : p.year || "n.d.";
  const title = p.title.replace(/[.]$/, "");
  const end = /[?!]$/.test(title) ? "" : ".";
  const at = [p.venue, vol].filter(Boolean).join(", ") + (p.pages ? `, ${p.pages}` : "");
  const text = `${authors}${authors && !authors.endsWith(".") ? "." : ""} (${when}). ${title}${end}${at ? " " + at + "." : ""}`;
  return { text: collapse(text), journal: p.venue || "", url };
}

// The list a paper belongs in, from its heading: Chinese or not, journal or conference.
function listKind(page, heading) {
  const h = heading || "";
  const zh = /中文|chinese|國內|domestic/i.test(h);
  const kind = /研討會|會議|conference|proceeding|poster|presentation/i.test(h)
    ? "conference"
    : /期刊|journal|article/i.test(h)
      ? "journal"
      : /專書|書籍|book|chapter/i.test(h)
        ? "other"
        : /conference/i.test(page)
          ? "conference"
          : "any";
  return { zh, kind };
}
function fit(info, cls, zh) {
  if (info.kind !== "any" && info.kind !== cls) return -1;
  if (info.zh && !zh) return -1;
  return (info.kind === cls ? 2 : cls === "other" ? 0.5 : 1) + (info.zh === zh ? 1 : 0);
}

const pubMeta = (p) => ({ authors: [{ literal: apaAuthors(p.authors) }], year: p.year, title: p.title, journal: p.venue || "", volume: p.volume || "", issue: p.issue || "", pages: p.pages || "", article: "", doi: p.doi || "", pmid: "" });

// Where a new entry goes so the list stays newest first: before the first
// entry of the same year or older (in-press papers go to the top).
function insertAt(container, year) {
  if (!year) return 0;
  const items = [...container.children];
  const i = items.findIndex((el) => {
    const y = yearOf(el.textContent);
    return y !== null && y <= year;
  });
  return i < 0 ? items.length : i;
}

// The number of a numbered entry ("12."); years and other bare numbers are not.
const ENTRY_NUMBER = /^\d{1,3}[.．、)]$/;
const numberNode = (item) => {
  const first = item.querySelector("*") || item;
  return ENTRY_NUMBER.test(first.textContent.trim()) ? first : null;
};
// page.js renumbers only lists already counted 1, 2, 3…; a hand-kept list
// that slipped ("22. 23. 23.") would give the new entry a copied number.
// Such a list is counted again from its start, and the lists after it that
// continue it (<ol start>) follow.
function renumberLoose(container) {
  const run = (list, from) => {
    const nodes = [...list.children].map(numberNode);
    if (!nodes.length || nodes.some((n) => !n)) return null;
    nodes.forEach((n, i) => {
      const text = String(from + i) + n.textContent.trim().slice(-1);
      if (n.textContent.trim() !== text) n.textContent = n.textContent.replace(/\S+/, text);
    });
    return from + nodes.length;
  };
  const start = Number.parseInt(container.getAttribute("start") || "1", 10) || 1;
  let next = run(container, start);
  if (next === null) return;
  for (let el = container.nextElementSibling; el; el = el.nextElementSibling) {
    if (el.tagName !== container.tagName) continue;
    // A list that starts again at 1 is a list of its own; one that counts on
    // (by its start attribute, or only by its numbers) continues this one.
    const first = el.children[0] && numberNode(el.children[0]);
    if (!first) break;
    if (el.hasAttribute("start")) {
      if (el.getAttribute("start") !== String(next)) el.setAttribute("start", String(next));
    } else if (Number.parseInt(first.textContent, 10) <= 1) break;
    const after = run(el, next);
    if (after === null) break;
    next = after;
  }
}

// Adds a paper to a list at its place. → true when added.
function addPub(doc, list, p) {
  const section = sectionElements(doc)[list.section];
  const container = nodeAt(section, list.path);
  if (!container) return false;
  const at = insertAt(container, p.year);
  let ok;
  if (list.shape === "citation") {
    const f = formatPub(p);
    // The DOI link like the list's own (class="doi" …), even when the top entry has none.
    const links = [...container.querySelectorAll("a[href]")];
    const linkModel = links.find((a) => /doi\.org/i.test(a.getAttribute("href"))) || links[0] || null;
    ok = addCitation(section, list.path, { text: f.text, bold: list.bold && f.text.includes(list.bold) ? list.bold : "", journal: f.journal, url: f.url, linkModel });
  } else ok = addFieldsItem(section, list.path, list.fields, fieldValuesFor(list.fields, pubMeta(p)));
  if (ok && at > 0) moveItem(section, list.path, 0, at);
  if (ok) renumberLoose(container);
  return ok;
}

// Withdrawals are more conservative than adding an entry. Match its whole title and DOI, not a
// truncated title prefix. A changed or ambiguous entry needs human review. The marker includes
// the exact item we inserted except for a list's shifting number.
const normalizedDoi = (s) => String(s || "").trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,"").toLowerCase();
const itemMark = (el) => sig([collapse(el.textContent).replace(/^\d+[.、)]\s*/,""),[...el.querySelectorAll("a[href]")].map(a=>a.getAttribute("href"))]);
function withdrawalHits(doc, rec) {
  const full=squash(rec.title);
  const doi=normalizedDoi(rec.doi);
  const hits=[];
  for(const list of publicationLists(doc)){
    const section=sectionElements(doc)[list.section];
    const container=nodeAt(section,list.path);
    [...container.children].forEach((item,index)=>{
      const text=squash(item.textContent);
      const exactDoi=!!doi && [...item.querySelectorAll("a[href]")].some(a=>normalizedDoi(a.getAttribute("href"))===doi);
      if (exactDoi || (full && text.includes(full))) hits.push({list,section,index,proof:itemMark(item),full:!!full && text.includes(full),exactDoi});
    });
  }
  return hits;
}

function publicationItem(doc, versions) {
  return identify(versions, (v,place) => withdrawalHits(doc,v).map(hit => ({
    key:[hit.list.section,...hit.list.path,hit.index].join("."),
    valid:hit.full && (place.proof ? hit.proof===place.proof : hit.exactDoi),
    hit,
  })));
}
function publicationRow(rows, versions) {
  return identify(versions, (v,place) => rows.flatMap((row,index) => {
    const title=squash(row.title)===squash(v.title);
    const doi=!!v.doi && normalizedDoi(row.doi)===normalizedDoi(v.doi);
    return title || doi ? [{ key:index, valid:title && (place.proof ? sig(row)===place.proof : doi), hit:{index} }] : [];
  }));
}

/* ------------------------------------------------ publication data files */
// A site that renders its list from a JSON file ({ publications: [{ title,
// authors, venue, date, type }] }) gets the paper there, once for both languages.
function readPubData(text) {
  try {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.publications) || !data.publications.every((x) => x && typeof x.title === "string")) return null;
    const nl = text.includes("\r\n") ? "\r\n" : "\n";
    const indent = text.match(/^\{\r?\n([ \t]+)"/)?.[1] || "  ";
    const write = (d) => JSON.stringify(d, null, indent).replace(/\n/g, nl) + (/\r?\n$/.test(text) ? nl : "");
    // Only a file JSON.stringify writes the same way can be rewritten without other changes.
    if (write(data) !== text) return null;
    return { data, write };
  } catch {
    return null;
  }
}
// `asOf` (the platform's generated_at) dates an accepted paper without a year,
// so the site's newest-first sort shows it on top rather than last.
function pubDataEntry(p, sample, asOf = "") {
  const keys = sample ? Object.keys(sample) : ["date", "type", "title", "authors", "venue"];
  const cls = pubClass(p);
  const value = {
    date: (p.published_on || "").slice(0, 7) || (p.year ? String(p.year) : p.status === "accepted" ? String(asOf || "").slice(0, 7) : ""),
    type: cls === "journal" ? "期刊論文" : cls === "conference" ? "研討會論文" : p.kind_label || "其他",
    title: p.title,
    authors: collapse(p.authors),
    venue: [p.venue, p.volume ? p.volume + (p.issue ? `(${p.issue})` : "") : "", p.pages].filter(Boolean).join(", "),
    year: p.year,
    doi: p.doi || "",
  };
  const out = {};
  for (const k of keys) out[k] = k in value ? value[k] : "";
  if (p.doi) out.doi = p.doi;
  return out;
}
const pubDataYear = (e) => Number(String(e.date || e.year || "").slice(0, 4)) || 0;

/* ------------------------------------------------------------- members */
const PI_HEADING = /主持人|指導教授|principal investigator|\bPI\b|advisor/i;
const ALUMNI = /畢業|校友|歷屆|alumni|graduat|former/i;
const LEVEL_HEADING = { phd: /博士|ph\.?\s?d|doctoral/i, master: /碩士|master/i, undergrad: /大學部|學士|專題生|undergrad/i, other: /助理|assistant|staff|博士後|postdoc/i };
const LEVEL_SHORT = { phd: ["博士", "PhD"], master: ["碩士", "Master's"], undergrad: ["學士", "Undergraduate"], other: ["", ""] };

const itemName = (item) => collapse(collectFields(item, item).find((f) => f.kind === "text" && collapse(f.value))?.value).replace(/\s*[（(].*$/, "");
const sameName = (a, b) => !!a && !!b && squash(a) === squash(b);

// The member lists of a page: current ones (not the PI's block) and 畢業成員.
function memberTargets(doc, teacherNames) {
  const current = [];
  let alumni = null;
  sectionElements(doc).forEach((section, si) => {
    for (const list of describeNode(section).lists) {
      if (list.label !== "成員" && list.label !== "畢業成員") continue;
      const container = nodeAt(section, list.path);
      const heading = headingFor(container, section);
      if (PI_HEADING.test(heading) || teacherNames.some((n) => n && heading.includes(n))) continue;
      const first = container.children[0];
      if (first && teacherNames.some((n) => sameName(itemName(first), n))) continue;
      if (list.label === "畢業成員" || ALUMNI.test(heading)) {
        if (!alumni) alumni = { section: si, path: list.path, heading };
      } else current.push({ section: si, path: list.path, heading, level: Object.keys(LEVEL_HEADING).find((k) => LEVEL_HEADING[k].test(heading)) || null });
    }
  });
  return { current, alumni };
}
function findMember(doc, targets, name) {
  for (const t of [...targets.current, ...(targets.alumni ? [targets.alumni] : [])]) {
    const section = sectionElements(doc)[t.section];
    const items = [...nodeAt(section, t.path).children];
    const index = items.findIndex((el) => sameName(itemName(el), name));
    if (index >= 0) return { target: t, section, index, alumni: t === targets.alumni };
  }
  return null;
}

function memberItem(doc, targets, rec, path) {
  const versions=knownPlaces(rec).get(path) || [];
  // Legacy records only stored one name per language. They still require a unique match.
  for (const v of [rec,...(rec.history || [])]) {
    if (!v.places && v.owned) versions.push({version:v,place:{}});
  }
  return identify(versions, (v,place) => {
    const name=place.name || (isEn(path) ? v.name_en || v.name : v.name);
    return [...targets.current,...(targets.alumni ? [targets.alumni] : [])].flatMap(t => {
      const section=sectionElements(doc)[t.section];
      return [...nodeAt(section,t.path).children].flatMap((item,index) => {
        if (!sameName(itemName(item),name)) return [];
        return [{
          key:[t.section,...t.path,index].join("."),
          valid:!place.proof || place.proof===itemMark(item),
          hit:{ target:t,section,index,alumni:t===targets.alumni },
        }];
      });
    });
  });
}

const RESEARCH_HEADING = /研究方向|研究主題|研究興趣|研究簡介|研究領域|research/i;
const HEADINGS = "h1, h2, h3, h4, h5, h6";

// Fills a copied member card: name, role, initial, research direction; every
// other word of the person it was copied from is removed or emptied.
function fillMember(item, { name, role, direction, label }) {
  const doc = item.ownerDocument;
  item.removeAttribute("hidden");
  // Photos: the copy must not show someone else's face.
  for (const img of [...item.querySelectorAll("img")]) {
    if (/avatar/i.test(img.getAttribute("class") || "")) {
      const span = doc.createElement("span");
      span.setAttribute("class", img.getAttribute("class"));
      span.textContent = name.slice(0, 1);
      img.replaceWith(span);
    } else if (!/placeholder|sample|avatar-default/i.test(img.getAttribute("src") || "")) {
      const sibling = [...(item.parentElement?.querySelectorAll("img") || [])].find((x) => /placeholder|sample|avatar-default/i.test(x.getAttribute("src") || ""));
      if (sibling) {
        img.setAttribute("src", sibling.getAttribute("src"));
        img.setAttribute("alt", sibling.getAttribute("alt") || "");
      } else img.remove();
    }
  }
  for (const el of item.querySelectorAll("[class*='avatar']")) if (!el.children.length && collapse(el.textContent).length <= 2) el.textContent = /^[\x00-\x7f]+$/.test(name) ? (name.trim().split(/\s+/).pop() || name).slice(0, 1).toUpperCase() : name.slice(0, 1);
  // Blocks: a heading and what follows it (學經歷, 論文題目, 研究簡介 …).
  const blocks = [...item.querySelectorAll(HEADINGS)]
    .map((h) => h.parentElement)
    .filter((b, i, all) => b && b !== item && all.indexOf(b) === i && b.querySelectorAll(HEADINGS).length === 1 && !b.querySelector("[class*='name']"));
  let research = blocks.find((b) => RESEARCH_HEADING.test(b.querySelector(HEADINGS).textContent));
  if (!research && direction && blocks.length) {
    research = blocks[0];
    research.querySelector(HEADINGS).textContent = label;
  }
  for (const b of blocks) {
    if (b === research && direction) {
      const h = b.querySelector(HEADINGS);
      const body = [...b.querySelectorAll("p, li")];
      if (!body.length) {
        const p = doc.createElement("p");
        h.after(doc.createTextNode("\n"), p);
        body.push(p);
      }
      body[0].textContent = direction;
      body.slice(1).forEach((x) => {
        const ws = x.previousSibling;
        if (ws?.nodeType === 3 && !ws.nodeValue.trim()) ws.remove();
        x.remove();
      });
    } else {
      const ws = b.previousSibling;
      if (ws?.nodeType === 3 && !ws.nodeValue.trim()) ws.remove();
      b.remove();
    }
  }
  // The rest: first text is the name, second the role, a "研究主題：…" line keeps its label.
  const fields = collectFields(item, item).filter((f) => f.kind === "text" && collapse(f.value) && !(research && research.contains(nodeAt(item, f.path))));
  fields.forEach((f, i) => {
    const el = nodeAt(item, f.path);
    if (!el) return;
    const old = collapse(f.value);
    let value = "";
    if (i === 0) value = name;
    else if (i === 1) value = role;
    else if (direction && !research && i === 2) {
      const prefix = old.match(/^[^：:]{1,12}[：:]\s*/)?.[0] || "";
      value = prefix + direction;
    }
    el.nodeValue = value ? el.nodeValue.replace(/\S[\s\S]*\S|\S/, () => value) : "";
  });
  return true;
}

// The words a member shows on a page of this language.
function memberWords(m, en) {
  const name = en ? m.name_en || m.name : m.name;
  const role = en ? m.level_label_en || m.level_label : m.level_label;
  const direction = en ? m.research_direction_en || "" : m.research_direction || "";
  return { name, role, direction, label: en ? "Research Focus" : "研究方向" };
}
function alumniValues(item, m, en) {
  const fields = collectFields(item, item).filter((f) => f.kind === "text");
  const short = LEVEL_SHORT[m.level][en ? 1 : 0];
  const name = en ? m.name_en || m.name : m.name;
  const year = m.graduated_year ? String(m.graduated_year) : "";
  return fields.map((f) => {
    const cls = nodeAt(item, f.elementPath)?.getAttribute?.("class") || "";
    if (/year/i.test(cls) || /^\d{4}$/.test(collapse(f.value))) return year;
    if (/name/i.test(cls) || f === fields.find((x) => !/^\d{4}$/.test(collapse(x.value)))) return short ? (en ? `${name} (${short})` : `${name}（${short}）`) : name;
    return "";
  });
}
function fillAlumnus(item, m, en) {
  const values = alumniValues(item, m, en);
  const fields = collectFields(item, item).filter((f) => f.kind === "text");
  fields.forEach((f, i) => {
    const el = nodeAt(item, f.path);
    if (el) el.nodeValue = values[i] ? el.nodeValue.replace(/\S[\s\S]*\S|\S/, () => values[i]) : "";
  });
  item.removeAttribute("hidden");
  return true;
}
// Removes the item; the last one of a list is emptied and hidden (the list keeps its shape).
function dropItem(section, path, index) {
  if (removeItem(section, path, index)) return true;
  const item = nodeAt(section, path)?.children[index];
  if (!item) return false;
  for (const f of collectFields(item, item)) {
    const el = nodeAt(item, f.path);
    if (f.kind === "text" && el) el.nodeValue = "";
  }
  for (const img of item.querySelectorAll("img")) img.remove();
  item.setAttribute("hidden", "");
  return true;
}

/* --------------------------------------------------------- the profile */
const PROFILE_HEADINGS = [
  ["bio", /^(簡介|個人簡介|主持人簡介|關於|關於我|about|about me|biography|bio)$/i],
  ["education", /^(學歷|教育背景|education)$/i],
  ["experience", /^(經歷|現職與經歷|工作經歷|學經歷|experience|work experience|positions?|positions? (&|and) roles|appointments)$/i],
  ["expertise", /^(專長|研究專長|專業領域|expertise|specialt(y|ies)|areas of expertise)$/i],
  ["contact", /^(聯絡方式|聯絡資訊|聯絡|連結與聯絡|contact|contact information|links (&|and) contact)$/i],
];
const BIO_CLASS = /(^|[\s_-])(bio|biography)($|[\s_-])/i;

// Blocks of the teacher's profile on a page: a heading the profile knows,
// close to the teacher's name (the same card).
function profileBlocks(doc, names) {
  const near = (el) => {
    for (let a = el.parentElement, n = 0; a && n < 4; a = a.parentElement, n++) {
      if (/^(body|main|section)$/i.test(a.tagName)) return false;
      if (names.some((x) => x && a.textContent.includes(x))) return true;
    }
    return false;
  };
  const out = [];
  for (const h of doc.body.querySelectorAll(HEADINGS)) {
    const text = collapse(h.textContent);
    const field = PROFILE_HEADINGS.find(([, re]) => re.test(text))?.[0];
    if (!field || !near(h)) continue;
    const body = [];
    for (let el = h.nextElementSibling; el && !el.matches(HEADINGS); el = el.nextElementSibling) body.push(el);
    if (body.length) out.push({ field, heading: text, h, body });
  }
  for (const el of doc.body.querySelectorAll("p[class]"))
    if (BIO_CLASS.test(el.getAttribute("class")) && near(el) && !out.some((b) => b.body.includes(el))) out.push({ field: "bio", heading: "簡介", h: null, body: [el] });
  return out;
}

const itemText = (el) => collapse(el.textContent);
// The innermost element holding an item's words (<span class="chip"><strong>…</strong></span>).
function textHolder(el) {
  let n = el;
  while (n.children.length === 1 && collapse(n.textContent) === collapse(n.children[0].textContent)) n = n.children[0];
  return n.children.length ? null : n;
}
// Makes a list read `texts`, item for item, keeping the first item's markup.
function setListTexts(container, texts) {
  const items = [...container.children];
  if (!items.length || items.some((x) => x.tagName !== items[0].tagName) || !texts.length) return false;
  if (items.length === texts.length && items.every((x, i) => itemText(x) === texts[i])) return false;
  if (items.some((x) => !textHolder(x))) return false; // links or other markup inside: not ours to rewrite
  const doc = container.ownerDocument;
  const gap = items[1]?.previousSibling?.nodeType === 3 ? items[1].previousSibling.nodeValue : items[0].previousSibling?.nodeType === 3 ? items[0].previousSibling.nodeValue : "\n";
  const place = (el, text) => {
    const holder = textHolder(el);
    const lead = holder.textContent.match(/^\s*/)[0];
    const trail = holder.textContent.match(/\s*$/)[0];
    holder.textContent = lead + text + (holder.textContent.trim() ? trail : "");
  };
  texts.forEach((t, i) => {
    if (i < items.length) return place(items[i], t);
    const copy = items[items.length - 1].cloneNode(true);
    copy.removeAttribute("id");
    container.lastElementChild.after(doc.createTextNode(/\S/.test(gap) ? "\n" : gap), copy);
    place(copy, t);
  });
  for (const extra of items.slice(texts.length)) {
    const ws = extra.previousSibling;
    if (ws?.nodeType === 3 && !ws.nodeValue.trim()) ws.remove();
    extra.remove();
  }
  return true;
}
const periodText = (x, en) => {
  const t = en ? x.text_en : x.text;
  return x.period ? (en ? `${t} (${x.period})` : `${t}（${x.period}）`) : t;
};
// What the platform has for one profile field on a page of this language; null = nothing to write.
function profileValue(teacher, field, en) {
  if (field === "bio") return (en ? teacher.bio_en : teacher.bio) || null;
  if (field === "expertise") {
    const list = en ? teacher.expertise_en : teacher.expertise;
    return list.length ? list : null;
  }
  if (field === "education" || field === "experience") {
    const list = teacher[field];
    if (!list.length || (en && list.some((x) => !x.text_en))) return null;
    return list.map((x) => periodText(x, en));
  }
  if (field === "contact") return teacher.email_public || teacher.phone || teacher.office || teacher.orcid ? teacher : null;
  return null;
}
// Updates one block. → true when it changed.
function writeBlock(block, field, value) {
  const doc = block.body[0].ownerDocument;
  if (field === "bio") {
    const p = block.body.find((el) => /^p$/i.test(el.tagName) && !el.children.length);
    if (!p || itemText(p) === value) return false;
    const lead = p.textContent.match(/^\s*/)[0];
    const trail = p.textContent.match(/\s*$/)[0];
    p.textContent = lead + value + trail;
    return true;
  }
  if (field === "contact") {
    let changed = false;
    const lines = block.body.flatMap((el) => (el.matches("ul, ol") ? [...el.children] : [el]));
    for (const li of lines) {
      const t = itemText(li);
      const a = li.querySelector("a[href]");
      const set = (re, v) => {
        if (!v) return;
        const holder = textHolder(li);
        if (!holder) return;
        const m = holder.textContent.match(re);
        if (m && collapse(holder.textContent.slice(m.index + m[0].length)) !== v) {
          holder.textContent = holder.textContent.slice(0, m.index + m[0].length) + v;
          changed = true;
        }
      };
      if (/^(電話|tel|phone)\s*[:：]/i.test(t)) set(/^\s*(電話|tel|phone)\s*[:：]\s*/i, value.phone);
      else if (/^(研究室|辦公室|office|room)\s*[:：]/i.test(t)) set(/^\s*(研究室|辦公室|office|room)\s*[:：]\s*/i, value.office);
      else if (a && /^mailto:/i.test(a.getAttribute("href")) && value.email_public && a.getAttribute("href").slice(7).toLowerCase() !== value.email_public.toLowerCase()) {
        if (collapse(a.textContent) === a.getAttribute("href").slice(7)) a.textContent = value.email_public;
        a.setAttribute("href", "mailto:" + value.email_public);
        changed = true;
      } else if (a && /orcid\.org\//i.test(a.getAttribute("href")) && value.orcid && !a.getAttribute("href").includes(value.orcid)) {
        a.setAttribute("href", "https://orcid.org/" + value.orcid);
        changed = true;
      }
    }
    return changed;
  }
  // education / experience / expertise: a list (ul, ol, or a row of chips)
  const list = block.body.find((el) => el.matches("ul, ol")) || block.body.find((el) => el.children.length >= 1 && [...el.children].every((c) => c.tagName === el.children[0].tagName && !c.matches(HEADINGS)));
  return list ? setListTexts(list, value) : false;
}
// For the suggestions: what the profile has that no page shows.
const PROFILE_LABEL = { bio: "簡介", education: "學歷", experience: "經歷", expertise: "專長", contact: "聯絡方式" };

/* ------------------------------------------------------------ the plan */
// texts: { path: text } — the site's pages and data files (draft or published).
// mode: "manual" (from the editor, everything), "hourly" (the profile only
// once it was synced by hand and the platform changed it since), "removals"
// (only taking out people sync added whom the platform no longer returns).
// → { texts: changed files, changes, suggestions, counts, map, removed: [names], profile }
export function planSync({ texts, data, map: oldMap = {}, mode = "manual" }) {
  const map = {
    pubs: { ...(oldMap.pubs || {}) },
    members: { ...(oldMap.members || {}) },
    profile: oldMap.profile ? { ...oldMap.profile } : null,
  };
  const now = { ...texts };
  const changes = [];
  const suggestions = [];
  const counts = { added: 0, updated: 0, removed: 0 };
  const removed = [];
  const failed = new Set();
  // Counted per paper, person or profile field (`key`), not per page: a paper
  // added to the Chinese and the English page is one 新增.
  const seen = { added: new Set(), updated: new Set(), removed: new Set() };
  const note = (op, kind, title, path, key, extra = {}) => {
    changes.push({ op, kind, title, where: path ? where(path) : "", ...extra });
    const bucket = op === "add" ? "added" : op === "remove" ? "removed" : "updated";
    seen[bucket].add(key);
    counts[bucket] = seen[bucket].size;
  };
  const edit = (path, mutate) => {
    if (typeof now[path] !== "string") return false;
    const r = safeEdit(now[path], mutate);
    if (r.ok) now[path] = r.html;
    else if (r.reason === "conflict" || r.reason === "verify") failed.add(path);
    return r.ok;
  };
  const docOf = (path) => parsePage(now[path]).doc;
  const t = data.teacher;
  const names = [t.name, t.name_en].filter(Boolean);
  const pages = Object.keys(texts).filter((p) => /\.html?$/i.test(p) && /<body[\s>]/i.test(texts[p]));

  /* ---- 成員 ---- */
  const memberPages = pages.filter((p) => MEMBERS_PAGE.test(p));
  const byId = new Map(data.members.map((m) => [m.id, m]));
  // People sync added whom the platform no longer returns: out, wherever they are.
  for (const [id, rec] of Object.entries(map.members)) {
    if (byId.has(id)) continue;
    if (!rec.owned) {
      suggestions.push(`「${rec.name}」之前在研究平台上，現在不在了（可能取消了同意公開）。網站上的這位是手動加的，同步不會動，請確認是否要移除。`);
      delete map.members[id];
      continue;
    }
    let all = true;
    for (const path of memberPages) {
      const doc = docOf(path);
      const match = memberItem(doc,memberTargets(doc,names),rec,path);
      if (match === null) continue;
      if (match === false) { all=false; continue; }
      const name = itemName(nodeAt(match.section,match.target.path).children[match.index]);
      const ok = edit(path, (d) => {
        const hit = memberItem(d,memberTargets(d,names),rec,path);
        return hit ? dropItem(hit.section, hit.target.path, hit.index) : false;
      });
      if (ok) note("remove", "member", name, path, "m:" + id);
      else all = false;
    }
    if (all) {
      removed.push(rec.name);
      delete map.members[id];
    } else suggestions.push(`「${rec.name}」要從網站移除，但頁面這一行沒辦法自動改，請到編輯器刪除。`);
  }

  if (mode !== "removals") {
    const hasAlumni = memberPages.some((path) => memberTargets(docOf(path), names).alumni);
    let noAlumni = 0;
    let noList = 0;
    for (const m of data.members) {
      const rec = map.members[m.id];
      const s = sig(m);
      if (rec && rec.sig === s) continue;
      if (!memberPages.length) {
        noList++;
        continue;
      }
      if (!m.current && !hasAlumni && !rec) {
        noAlumni++;
        continue;
      }
      let owned = rec ? rec.owned : null;
      let touched = false;
      const written = [];
      const remember = (path, name) => {
        const doc = docOf(path);
        const match = findMember(doc,memberTargets(doc,names),name);
        const item = match && nodeAt(match.section,match.target.path).children[match.index];
        written.push({ page:path, name, proof:item ? itemMark(item) : null });
      };
      for (const path of memberPages) {
        const en = isEn(path);
        const words = memberWords(m, en);
        const doc = docOf(path);
        const targets = memberTargets(doc, names);
        if (!targets.current.length && !targets.alumni) continue;
        const existing = rec ? memberItem(doc,targets,rec,path) : findMember(doc, targets, words.name);
        if (existing === false) {
          suggestions.push(`「${words.name}」的成員卡片重複或已編輯，沒辦法自動改，請核對「${where(path)}」。`);
          continue;
        }
        if (existing && !rec) {
          // Already on the site, entered by hand: left as it is.
          owned = owned ?? false;
          continue;
        }
        if (rec && !rec.owned) continue;
        if (!existing && rec) continue; // the teacher took them off this page: stays off
        const wantAlumni = !m.current;
        if (existing && existing.alumni === wantAlumni) {
          const ok = edit(path, (d) => {
            const hit = memberItem(d,memberTargets(d,names),rec,path);
            if (!hit) return false;
            const item = nodeAt(hit.section, hit.target.path).children[hit.index];
            return wantAlumni ? fillAlumnus(item, m, en) : fillMember(item, words);
          });
          if (ok) {
            remember(path,words.name);
            note("update", "member", words.name, path, "m:" + m.id);
            touched = true;
          }
          continue;
        }
        if (wantAlumni && !targets.alumni) {
          // Graduated and this page has no 畢業成員: off the current list.
          if (existing) {
            const ok = edit(path, (d) => {
              const hit = memberItem(d,memberTargets(d,names),rec,path);
              return hit ? dropItem(hit.section, hit.target.path, hit.index) : false;
            });
            if (ok) {
              note("remove", "member", words.name + "（已畢業）", path, "m:" + m.id);
              touched = true;
            }
          }
          continue;
        }
        const ok = edit(path, (d) => {
          const tg = memberTargets(d, names);
          if (existing) {
            const hit = memberItem(d,tg,rec,path);
            if (hit) dropItem(hit.section, hit.target.path, hit.index);
          }
          if (wantAlumni) {
            const section = sectionElements(d)[tg.alumni.section];
            return addItemAtTop(section, tg.alumni.path, (copy) => fillAlumnus(copy, m, en));
          }
          const list = tg.current.find((x) => x.level === m.level) || tg.current.find((x) => !x.level) || tg.current[0];
          if (!list) return false;
          const section = sectionElements(d)[list.section];
          if (!addItem(section, list.path)) return false;
          const container = nodeAt(section, list.path);
          return fillMember(container.children[container.children.length - 1], words);
        });
        if (ok) {
          remember(path,words.name);
          note(existing ? "update" : "add", "member", words.name + (wantAlumni ? "（畢業成員）" : ""), path, "m:" + m.id);
          owned = true;
          touched = true;
        }
      }
      if (owned === null && !touched) continue;
      if (touched || !rec) map.members[m.id] = rememberEntry(rec,{
        name:m.name, name_en:m.name_en, sig:s, owned:!!owned, places:written,
      });
    }
    if (noAlumni) suggestions.push(`研究平台有 ${noAlumni} 位畢業成員，網站沒有「畢業成員」清單，所以沒有放上。需要的話可以在成員頁加一個畢業成員區塊。`);
    if (noList) suggestions.push(`研究平台有 ${noList} 位成員，網站找不到成員頁（members.html），所以沒有放上。`);
  }

  /* ---- 論文 ---- */
  // Never infer a removal from partial data or from a legacy source that did not supply totals.
  if (data.complete) {
    const present=new Set(data.publications.map(p=>p.id));
    for (const [id,rec] of Object.entries(map.pubs)) {
      if (present.has(id)) continue;
      let unresolved=false;
      for (const [path,versions] of knownPlaces(rec)) {
        if (!(path in now)) continue;
        if (versions[0].place.file) {
          const reader=readPubData(now[path]);
          if (!reader) {unresolved=true;continue}
          const rows=reader.data.publications;
          const match=publicationRow(rows,versions);
          if (match===null) continue;
          if (!match) { unresolved=true; continue; }
          rows.splice(match.index,1);
          now[path]=reader.write(reader.data);
          note("remove","pub",rec.title,null,"p:"+id,{where:"論文資料檔"});
        } else {
          const match=publicationItem(docOf(path),versions);
          if (match===null) continue;
          if (!match) { unresolved=true; continue; }
          const ok=edit(path,d=>{
            const hit=publicationItem(d,versions);
            if (!hit || !dropItem(hit.section,hit.list.path,hit.index)) return false;
            const container=nodeAt(hit.section,hit.list.path);
            if (container) renumberLoose(container);
            return true;
          });
          if (ok) note("remove","pub",rec.title,path,"p:"+id);
          else unresolved=true;
        }
      }
      if (unresolved) suggestions.push(`有一筆已停止公開的成果沒辦法自動改。請檢查「${rec.title}」是否重複或曾手動編輯。`);
      else delete map.pubs[id];
    }
  }
  if (mode !== "removals") {
    const pubPages = pages.filter((p) => PUBLICATION_PAGE.test(p));
    const dataFiles = Object.keys(texts).filter((p) => PUB_DATA_FILE.test(p) && readPubData(texts[p]));
    const lists = { zh: [], en: [] };
    for (const path of pubPages)
      for (const list of publicationLists(docOf(path))) lists[isEn(path) ? "en" : "zh"].push({ path, list, info: listKind(path, list.heading) });
    const indexFor = (lang) => siteIndex([...pubPages.filter((p) => isEn(p) === (lang === "en")).map((p) => now[p]), ...dataFiles.map((p) => now[p]), ...(now["js/enrich.js"] ? [now["js/enrich.js"]] : [])]);
    let index = { zh: indexFor("zh"), en: indexFor("en") };
    const refresh = () => (index = { zh: indexFor("zh"), en: indexFor("en") });
    const homeless = new Set();
    const other = new Set();
    // Oldest first, so that papers of the same year end up newest on top.
    for (const p of [...data.publications].reverse()) {
      const rec = map.pubs[p.id];
      const s = sig(p);
      if (rec?.gone || (rec && rec.sig === s)) continue;
      const cls = pubClass(p);
      const zh = zhPaper(p);
      const meta = { doi: p.doi, title: p.title };
      const places = [];
      let touched = false;
      if (rec) {
        // Sync put it there before and the platform changed it: replace our entry.
        let found = 0, blocked = false;
        for (const [path, versions] of knownPlaces(rec)) {
          const {place} = versions[0];
          if (typeof now[path] !== "string") continue;
          if (place.file) {
            const r = readPubData(now[path]);
            const match = r && publicationRow(r.data.publications,versions);
            if (!r || match === false) { blocked = true; continue; }
            if (match === null) continue;
            const i = match.index;
            found++;
            r.data.publications[i] = pubDataEntry(p, r.data.publications[i], data.generated_at);
            now[place.file] = r.write(r.data);
            places.push({...place,proof:sig(r.data.publications[i])});
            note("update", "pub", p.title, null, "p:" + p.id, { where: "論文資料檔" });
            touched = true;
            continue;
          }
          const match = publicationItem(docOf(path),versions);
          if (match === false) { blocked = true; continue; }
          if (match === null) continue;
          found++;
          const ok = edit(place.page, (d) => {
            const hit = publicationItem(d,versions);
            if (!hit) return false;
            const container = nodeAt(hit.section, hit.list.path);
            const oldItem = container.children[hit.index];
            if (!addPub(d, hit.list, p)) return false;
            const at = [...container.children].indexOf(oldItem);
            return at >= 0 ? dropItem(hit.section, hit.list.path, at) : false;
          });
          if (ok) {
            const hits=withdrawalHits(docOf(place.page),p);
            places.push({...place,proof:hits.length===1?hits[0].proof:null});
            note("update", "pub", p.title, place.page, "p:" + p.id);
            touched = true;
          }
        }
        if (blocked) suggestions.push(`「${rec.title}」有重複或手動改寫的書目，沒辦法自動改。請先核對網站上的註記。`);
        if (!found && !blocked) {
          // The teacher deleted it from the site: it stays deleted.
          map.pubs[p.id] = { ...rec, gone: true };
          continue;
        }
        if (touched) map.pubs[p.id] = rememberEntry(rec,{ title:p.title,doi:p.doi,sig:blocked ? null : s,places });
        if (touched) refresh();
        continue;
      }
      // New to the site?
      let placed = false;
      const listed = isListed(meta, index.zh) || isListed(meta, index.en);
      if (dataFiles.length && !lists.zh.length) {
        if (!listed) {
          const file = dataFiles[0];
          const r = readPubData(now[file]);
          const entry = pubDataEntry(p, r.data.publications[0], data.generated_at);
          const y = p.year || 9999;
          const at = r.data.publications.findIndex((e) => pubDataYear(e) && pubDataYear(e) <= y);
          r.data.publications.splice(at < 0 ? r.data.publications.length : at, 0, entry);
          now[file] = r.write(r.data);
          places.push({ file, proof:sig(entry) });
          note("add", "pub", p.title, null, "p:" + p.id, { where: "論文資料檔（中英文頁共用）" });
          placed = true;
        }
      } else {
        for (const lang of ["zh", "en"]) {
          if (isListed(meta, index[lang])) continue;
          const best = lists[lang].map((x) => ({ ...x, score: fit(x.info, cls, zh) })).filter((x) => x.score >= 0).sort((a, b) => b.score - a.score)[0];
          if (!best) {
            if (lists[lang].length) (cls === "other" ? other : homeless).add(p.id);
            continue;
          }
          const ok = edit(best.path, (d) => {
            const list = publicationLists(d).find((l) => l.section === best.list.section && l.path.join(".") === best.list.path.join("."));
            return list ? addPub(d, list, p) : false;
          });
          if (ok) {
            const hits=withdrawalHits(docOf(best.path),p);
            places.push({ page: best.path, heading: best.list.heading, proof:hits.length===1?hits[0].proof:null });
            note("add", "pub", p.title, best.path, "p:" + p.id);
            placed = true;
          }
        }
      }
      if (placed) {
        map.pubs[p.id] = { title: p.title, doi: p.doi, sig: s, places };
        refresh();
      }
    }
    if (other.size) suggestions.push(`研究平台有 ${other.size} 筆不是期刊或研討會的著作（例如書籍、專章），網站沒有對應的清單，所以沒有放上。`);
    if (homeless.size) suggestions.push(`有 ${homeless.size} 篇論文在網站上找不到合適的清單（例如沒有中文或研討會的清單），所以沒有放上，請到編輯器自己加。`);
    if (!pubPages.length && !dataFiles.length && data.publications.length) suggestions.push("網站沒有論文頁（publications.html），所以論文沒有放上。");
    else if (pubPages.length && !lists.zh.length && !dataFiles.length && data.publications.length) suggestions.push("論文頁上沒有認得出來的論文清單，所以論文沒有放上；請到編輯器用「加論文」。");
  }

  /* ---- 主持人 ---- */
  const profileSig = sig(t);
  const doProfile = mode === "manual" || (mode === "hourly" && map.profile && map.profile.sig !== profileSig);
  const shown = new Set();
  if (doProfile) {
    let wrote = true;
    for (const path of pages) {
      const en = isEn(path);
      const blocks = profileBlocks(docOf(path), names);
      if (!blocks.length) continue;
      blocks.forEach((b, i) => {
        const value = profileValue(t, b.field, en);
        shown.add(b.field);
        if (!value) return;
        const ok = edit(path, (d) => {
          const again = profileBlocks(d, names)[i];
          return again && again.field === b.field ? writeBlock(again, b.field, value) : false;
        });
        if (ok) note("update", "profile", b.heading, path, "f:" + b.field);
        else if (failed.has(path)) wrote = false;
      });
    }
    if (wrote) map.profile = { sig: profileSig };
    const missing = ["bio", "education", "experience", "expertise"].filter((f) => !shown.has(f) && profileValue(t, f, false));
    if (missing.length) suggestions.push(`研究平台的${missing.map((f) => "「" + PROFILE_LABEL[f] + "」").join("")}在網站上找不到放的位置（要在主持人名字旁、有同名標題的區塊），已經存進研究室檔案；可以請 AI 助手放上網站，或到編輯器自己加。`);
  } else if (mode === "hourly" && !map.profile) suggestions.push("主持人資料（簡介、學經歷、專長）第一次要在編輯器按「從研究平台同步」確認過，之後研究平台改了才會自動更新。");

  for (const path of failed) suggestions.push(`「${where(path)}」有些地方沒辦法自動改（這一行含有伺服器改不了的內容），請到編輯器處理。`);
  const changed = Object.fromEntries(Object.entries(now).filter(([path, text]) => text !== texts[path]));
  return { texts: changed, changes, suggestions: [...new Set(suggestions)], counts, map, removed };
}

// The teacher's profile for the lab profile (研究室檔案), so the AI writes with it.
export function teacherProfile(t) {
  const lines = (list) => list.map((x) => periodText(x, false)).join("；");
  return {
    name: t.name,
    title: t.title || "",
    bio: t.bio || "",
    expertise: t.expertise.join("、"),
    education: lines(t.education),
    experience: lines(t.experience),
    contact: [t.email_public, t.phone, t.office, t.orcid && "ORCID " + t.orcid].filter(Boolean).join("；"),
  };
}
