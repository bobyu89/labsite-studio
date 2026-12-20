// One admissions statement, projected to plain HTML. Only the template's
// labelled slots (or a site's explicit data-ls-join text nodes) participate.
// No server or runtime script is required when the site is exported.
import { editHtml, parsePage, pathOf, nodeAt } from "./page.js";

const SLOTS = 'body .zone-band[data-zone="join"] .zone-band__desc, body .join .join__lead, body [data-ls-join]';
export const PROGRAMS = [
  ["masters", "碩士班", "Master’s"],
  ["doctoral", "博士班", "PhD"],
  ["assistant", "研究助理", "Research assistants"],
];
export const STATUSES = {
  ask: ["可洽詢", "inquiries welcome"],
  open: ["招收中", "open"],
  closed: ["暫停招收", "closed"],
  ended: ["本期已截止", "applications closed"],
  omit: ["不列出", ""],
};

export function taipeiDate(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}

export function validDate(date) {
  return /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
}

// Store only the public, language-independent inputs alongside the visible
// text. Reopening a ZIP uses the same data as reopening a cloud draft.
function encode(fields) {
  return ["v1", fields.year, ...PROGRAMS.map(([key]) => fields[key]), fields.deadline].join(":");
}
function decode(value) {
  const [version, year, masters, doctoral, assistant, deadline] = value.split(":");
  const fields = { year, masters, doctoral, assistant, deadline };
  if (version !== "v1" || deadline === undefined || encode(fields) !== value || invalidFields(fields)) return null;
  return fields;
}

function invalidFields(fields) {
  if (fields.year && !/^(19|20|21)\d\d$/.test(fields.year)) return "請輸入四位數西元學年。";
  if (PROGRAMS.some(([key]) => !Object.hasOwn(STATUSES, fields[key]))) return "請確認各類別的招生狀態。";
  if (PROGRAMS.every(([key]) => fields[key] === "omit")) return "請至少列出一個招生類別。";
  if (fields.deadline && !validDate(fields.deadline)) return "請確認截止日期。";
  if (fields.deadline && !PROGRAMS.some(([key]) => fields[key] === "open")) return "目前沒有招收中的類別，請移除截止日期。";
  return "";
}

export function admissionText(fields, lang) {
  if (fields.mode === "custom") return fields[lang].trim();
  const en = lang === "en";
  const parts = [];
  for (const [key, zhName, enName] of PROGRAMS) {
    const choice = fields[key];
    if (choice === "omit" || !Object.hasOwn(STATUSES, choice)) continue;
    parts.push(en ? enName + ": " + STATUSES[choice][1] : zhName + STATUSES[choice][0]);
  }
  const prefix = fields.year ? fields.year + (en ? " intake · " : " 學年度｜") : "";
  if (fields.deadline) parts.push((en ? "Deadline: " : "截止日 ") + fields.deadline);
  return prefix + parts.join(en ? " · " : "、");
}

function targets(doc) {
  return [...doc.querySelectorAll(SLOTS)].filter((el) => !el.closest("template, noscript, svg"));
}

// A reminder is derived from the page that's already open. No background
// edits or network requests, even if the teacher arrives after a deadline.
export function expiredIntake(doc, today = taipeiDate()) {
  if (!doc) return "";
  for (const el of targets(doc)) {
    const value = el.getAttribute("data-ls-intake");
    const deadline = value && decode(value)?.deadline;
    if (deadline && deadline < today) return deadline;
  }
  return "";
}

export function endIntake(fields) {
  const next = { ...fields, deadline: "" };
  for (const [key] of PROGRAMS) if (fields[key] === "open") next[key] = "ended";
  return next;
}

const terms = /招生|招收|招募|招考|接受申請|申請入學|加入(?:我們|研究室)|\b(?:admissions?|recruit(?:s|ing|ment)?|openings?|accepting (?:new )?(?:students|applications)|join (?:our|the) lab)\b/i;
const isPlain = (el) => /^(SPAN|P|DIV)$/.test(el?.tagName) && [...el.childNodes].every((n) => n.nodeType === 3);
const canAttach = (el) => isPlain(el) && !el.closest(SLOTS) &&
  !el.closest('a, button, nav, hgroup, h1, h2, h3, h4, h5, h6, footer, template, noscript, svg, [hidden], [aria-hidden="true"], [contenteditable], .news, #news, .news-item, .pub-list, .member-list') &&
  !/^(?:招生|加入我們|招募|admissions?|join (?:us|the lab))$/i.test(el.textContent.trim()) &&
  terms.test(el.textContent) && el.textContent.trim().length <= 240;

// Older sites can opt in one paragraph at a time. Finding plausible text
// never turns it into a sync target. Only the teacher's choices do.
export function admissionCandidates(pages) {
  const options = [];
  for (const { path, html } of pages) {
    if (!html || !terms.test(html)) continue;
    const { doc } = parsePage(html);
    for (const el of doc.querySelectorAll("body p, body div, body span")) {
      if (!canAttach(el)) continue;
      options.push({ path, lang: path.startsWith("en/") ? "en" : "zh", text: el.textContent.trim(),
        attach: pathOf(el, doc.body), label: "自選段落", code: "", plain: true });
    }
  }
  return options;
}

export function admissionSlots(pages) {
  const slots = [];
  for (const { path, html } of pages) {
    if (!html || !/zone-band__desc|join__lead|data-ls-join/.test(html)) continue;
    const { doc } = parsePage(html);
    const lang = path.startsWith("en/") ? "en" : "zh";
    for (const el of targets(doc)) {
      const plain = isPlain(el);
      slots.push({ path, lang, at: pathOf(el, doc.body), text: el.textContent.trim(), code: el.getAttribute("data-ls-intake") || "", plain,
        label: el.matches(".zone-band__desc") ? "導覽摘要" : "招生說明" });
    }
  }
  return slots;
}

export function admissionIndex(pages, today = taipeiDate(), selected = []) {
  return admissionReport([...admissionSlots(pages), ...selected], today);
}

// The Worker collects slots one verified page at a time. Running the same
// comparison afterwards also catches disagreement between different pages.
export function admissionReport(slots, today = taipeiDate()) {
  const coded = slots.find((slot) => slot.code);
  const saved = coded && decode(coded.code);
  const languages = ["zh", "en"].filter((lang) => slots.some((slot) => slot.lang === lang));
  const first = (lang) => slots.find((s) => s.lang === lang)?.text || "";
  const fields = {
    mode: saved ? "status" : "custom", zh: first("zh"), en: first("en"),
    year: "", masters: "ask", doctoral: "ask", assistant: "omit", deadline: "", ...saved,
  };
  const issues = [];
  for (const slot of slots) {
    if (slot.attach) continue;
    let reason = "";
    if (!slot.plain) reason = "招生文字含連結或其他格式，請手動核對";
    else if (slot.code !== (coded?.code || "") || (coded && !saved) || slot.text !== admissionText(fields, slot.lang))
      reason = "招生資訊與其他位置或已確認的狀態不一致";
    else if (!slot.text) reason = "招生說明空白";
    if (reason) issues.push({ path: slot.path, reason: slot.label + " · " + reason });
  }
  let deadline = "", deadlinePath = "";
  for (const slot of slots) {
    const day = slot.code && decode(slot.code)?.deadline;
    if (day && (!deadline || day < deadline)) {
      deadline = day;
      deadlinePath = slot.path;
    }
  }
  if (deadline && deadline < today) issues.push({ path: deadlinePath, kind: "expired", reason: "招生截止日已過（" + deadline + "）" });
  return { slots, languages, fields, issues, deadline };
}

export function planAdmissions(pages, index, fields, today = taipeiDate()) {
  const { slots, languages } = index;
  if (!slots.length) throw new Error("沒有可同步的招生欄位。");
  const paths = new Set(pages.map((p) => p.path));
  if (slots.some((s) => !paths.has(s.path))) throw new Error("原頁已變更，請重新整理。");
  if (slots.some((s) => !s.plain)) throw new Error("有欄位含連結或特殊格式，請先在原頁核對，避免覆蓋。");
  if (fields.mode === "custom") {
    for (const lang of languages) {
      if (!fields[lang]?.trim() || fields[lang].trim().length > 240) throw new Error("每種語言請填寫 1 到 240 字的招生說明。");
    }
  } else {
    const error = invalidFields(fields);
    if (error) throw new Error(error);
    if (fields.deadline && fields.deadline < today) throw new Error("截止日期已過，請更新日期或移除後再套用。");
  }
  const code = fields.mode === "custom" ? "" : encode(fields);
  const updates = [];
  for (const { path, html } of pages) {
    const here = slots.filter((slot) => slot.path === path);
    if (!here.length) continue;
    const after = admissionText(fields, here[0].lang);
    const changes = [];
    const next = editHtml(html, (doc) => {
      const elements = targets(doc);
      const existing = here.filter((slot) => !slot.attach);
      if (elements.length !== existing.length) throw new Error("招生欄位已變更，請重新整理。");
      let i = 0;
      for (const slot of here) {
        const el = slot.attach ? nodeAt(doc.body, slot.attach) : elements[i++];
        if (!isPlain(el) || el.textContent.trim() !== slot.text || (el.getAttribute("data-ls-intake") || "") !== slot.code ||
          (slot.attach && !canAttach(el))) throw new Error("原文已變更，請重新整理。");
        if (slot.attach) el.setAttribute("data-ls-join", "");
        else if (slot.text === after && slot.code === code) continue;
        if (slot.text !== after) el.textContent = after;
        if (code) el.setAttribute("data-ls-intake", code);
        else el.removeAttribute("data-ls-intake");
        changes.push({ label: slot.label, before: slot.text, after, attach: !!slot.attach, target: { at: pathOf(el, doc.body) } });
      }
      return changes.length > 0;
    });
    if (changes.length) updates.push({ path, before: html, after: next, changes });
  }
  return updates;
}
