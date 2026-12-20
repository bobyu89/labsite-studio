// Compare only the PUBLIC content of a pinned published/draft pair. Ordering,
// pairing IDs and spelling of HTML attributes do not change what a visitor sees.
// Subtract multisets per page so repeated locations and removals are counted.
import { admissionIndex } from "./admissions.js";
import { academicPapers } from "./academicPapers.js";

function rows(pages) {
  const admissions = admissionIndex(pages).slots.map(({ path, label, text }) => ({ path, label, text }));
  const papers = [];
  for (const paper of academicPapers(pages, { includeCitations: false }).papers) {
    for (const row of [paper.zh, paper.en]) {
      if (!row) continue;
      const { group, year, title, authors, venue, url } = row;
      papers.push({ path: group.path, label: group.title, text: [year, title, authors, venue, url].filter(Boolean).join(" · ") });
    }
  }
  return { admissions, papers };
}

function unmatched(entries, base) {
  const key = (r) => JSON.stringify([r.path, r.label, r.text]);
  const counts = new Map();
  for (const r of base) counts.set(key(r), (counts.get(key(r)) || 0) + 1);
  const groups = new Map();
  for (const r of entries) {
    const id = key(r);
    if (counts.get(id)) {
      counts.set(id, counts.get(id) - 1);
      continue;
    }
    const lang = r.path.startsWith("en/") ? "en" : "zh";
    const group = JSON.stringify([lang, r.text]);
    if (!groups.has(group)) groups.set(group, { lang, text: r.text, locations: [] });
    groups.get(group).locations.push({ path: r.path, label: r.label });
  }
  return [...groups.values()];
}

export function academicRelease(revisions) {
  const pages = (version) => revisions.filter((r) => r[version]).map((r) => ({ path: r.path, html: r[version] }));
  const live = rows(pages("before"));
  const draft = rows(pages("after"));
  const changes = [];
  for (const kind of ["admissions", "papers"]) {
    const before = unmatched(live[kind], draft[kind]);
    const after = unmatched(draft[kind], live[kind]);
    const paths = new Set([...before, ...after].flatMap((g) => g.locations.map((l) => l.path)));
    if (paths.size) changes.push({ kind, before, after, pageCount: paths.size });
  }
  return changes;
}

// Keep the confirmation short. For each changed topic, offer a representative
// public page in each language. Never link to a removed page or a draft URL.
export function publishedExamples(changes, siteUrl) {
  if (!/^https?:\/\//i.test(siteUrl || "")) return [];
  const links = new Map();
  for (const { kind, after } of changes) {
    const preferred = kind === "admissions" ? "contact.html" : "publications.html";
    for (const lang of ["zh", "en"]) {
      const choices = after
        .filter((g) => g.lang === lang)
        .flatMap((g) => g.locations.map((l) => l.path))
        .filter((path) => /\.html?$/i.test(path) && !path.split("/").some((p) => !p || p === "." || p === ".."));
      const path = choices.find((p) => p.replace(/^en\//, "") === preferred) || choices[0];
      if (!path) continue;
      const href = siteUrl.replace(/\/?$/, "/") + path.split("/").map(encodeURIComponent).join("/");
      links.set(path, { path, lang, href });
    }
  }
  return [...links.values()];
}
