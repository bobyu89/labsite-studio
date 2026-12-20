import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "./dom.js";
import { admissionCandidates, admissionIndex, admissionText, planAdmissions, taipeiDate, expiredIntake, endIntake } from "../src/site/admissions.js";
import { academicPapers, paperFields, planPaper, previewPaper } from "../src/site/academicPapers.js";
import { parsePage, editHtml, sectionElements, nodeAt, addItem } from "../src/site/page.js";
import { publicationLists, addFieldsItem, addLinkToItem } from "../src/site/quickAdd.js";
import { paperIndex } from "../src/site/contentIndex.js";
import { publicationEntries, exportText, exportWord, filterByYear } from "../src/site/pubExport.js";
import { buildWizardSite } from "../src/site/wizard.js";
import { checkSite } from "../src/site/publishCheck.js";
import { healthFindings } from "../src/site/health.js";
import { academicRelease, publishedExamples } from "../src/site/academicRelease.js";
import { buildPreview, createPreviewCache } from "../src/site/preview.js";

const read = (path) => readFileSync(new URL("../templates/basic/" + path, import.meta.url), "utf8");
const paths = ["index.html", "research.html", "publications.html", "members.html", "contact.html"];
const basic = paths.flatMap((path) => [path, "en/" + path]).map((path) => ({ path, html: read(path) }));
const apply = (pages, updates) => pages.map(({ path, html }) => {
  const u = updates.find((entry) => entry.path === path);
  if (u) assert.equal(u.before, html);
  return { path, html: u ? u.after : html };
});
const pageWith = (body, path = "index.html") => ({ path, html: "<!doctype html><html><head></head><body>" + body + "</body></html>" });
const status = { mode: "status", year: "2027", masters: "open", doctoral: "closed", assistant: "omit", deadline: "2027-03-15" };
const date = "2027-03-01";

test("wizard fills the same admissions information at all 12 locations, including both home page leads", () => {
  const files = new Map(basic.map(({ path, html }) => [path, html]));
  const join_summary = { zh: "本期暫停招生。", en: "Applications are closed." };
  const out = buildWizardSite(files, JSON.parse(read("labsite/template.json")), { fill: { join_summary } });
  const index = admissionIndex([...out].map(([path, html]) => ({ path, html })));
  assert.equal(index.slots.length, 12);
  assert.deepEqual(index.issues, []);
  for (const s of index.slots) assert.equal(s.text, join_summary[s.lang]);
});

test("one change covers all intake slots, reopens as structured data and leaves other content intact", () => {
  const index = admissionIndex(basic);
  assert.equal(index.fields.mode, "custom");
  assert.deepEqual(index.issues, []);
  assert.throws(() => planAdmissions(basic.slice(1), index, status, date), /原頁已變更/);
  const updates = planAdmissions(basic, index, status, date);
  assert.equal(updates.length, 10);
  assert.equal(updates.flatMap((u) => u.changes).length, 12);
  const next = apply(basic, updates);
  const saved = admissionIndex(next, date);
  assert.deepEqual(saved.issues, []);
  for (const [key, value] of Object.entries(status)) assert.equal(saved.fields[key], value);
  for (const s of saved.slots) assert.equal(s.text, admissionText(status, s.lang));
  assert.equal(saved.fields.zh, "2027 學年度｜碩士班招收中、博士班暫停招收、截止日 2027-03-15");
  assert.equal(saved.fields.en, "2027 intake · Master’s: open · PhD: closed · Deadline: 2027-03-15");
  assert.deepEqual(planAdmissions(next, saved, saved.fields, date), []);
  for (const u of updates) {
    const links = (html) => [...parsePage(html).doc.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    assert.deepEqual(links(u.after), links(u.before));
  }
  const reset = apply(next, planAdmissions(next, saved, index.fields, date));
  assert.deepEqual(admissionIndex(reset).fields, index.fields);
  assert.ok(reset.every(({ html }) => !html.includes("data-ls-intake")));
});

test("old sites can opt in with one language, with text escaped and mixed content protected", () => {
  const site = [pageWith('<p data-ls-join>摘要</p><p>摘要</p>')];
  const index = admissionIndex(site);
  assert.deepEqual(index.languages, ["zh"]);
  const zh = '招收 <script> & "碩士生"';
  const next = apply(site, planAdmissions(site, index, { mode: "custom", zh }));
  assert.equal(admissionIndex(next).fields.zh, zh);
  assert.match(next[0].html, /&lt;script&gt; &amp;/);
  assert.match(next[0].html, /<p>摘要<\/p>/);
  const unsafe = [...site, pageWith('<p data-ls-join><a href="info">Contact</a></p>', "en/index.html")];
  const report = admissionIndex(unsafe);
  assert.match(report.issues[0].reason, /含連結/);
  assert.throws(() => planAdmissions(unsafe, report, status, date), /含連結/);
  assert.throws(() => planAdmissions(site, index, { mode: "custom", zh: " " }), /240/);
  assert.throws(() => planAdmissions(basic, admissionIndex(basic), { mode: "custom", zh, en: "" }), /240/);
  assert.throws(() => planAdmissions([], admissionIndex([]), status, date), /沒有可同步/);
});

test("legacy candidates require opt-in, keep unrelated text and can be recognized on the second visit", () => {
  assert.deepEqual(admissionCandidates(basic), []);
  const site = [
    pageWith('<nav><span>招生資訊</span></nav><p>本學年開放招生</p><p>其他招募活動</p><p>申請入學 <a href="form">連結</a></p><section id="news"><p>招生新聞</p></section>'),
    pageWith('<p>We are accepting new students.</p>', "en/index.html"),
  ];
  assert.equal(admissionIndex(site).slots.length, 0);
  const options = admissionCandidates(site);
  assert.deepEqual(options.map((s) => s.text), ["本學年開放招生", "其他招募活動", "We are accepting new students."]);
  const index = admissionIndex(site, date, [options[0], options[2]]);
  const updates = planAdmissions(site, index, status, date);
  assert.equal(updates.length, 2);
  assert.ok(updates.every((u) => u.changes.length === 1 && u.changes[0].attach));
  const next = apply(site, updates);
  assert.match(next[0].html, /<p>其他招募活動<\/p>/);
  assert.match(next[0].html, /申請入學 <a href="form">連結<\/a>/);
  assert.equal(admissionIndex(next, date).slots.length, 2);
  assert.deepEqual(admissionCandidates(next).map((s) => s.text), ["其他招募活動"]);
  const different = [{ ...site[0], html: site[0].html.replace("本學年開放招生", "目前停止招生") }, site[1]];
  assert.throws(() => planAdmissions(different, index, status, date), /原文已變更/);
});

test("intake validation, expired deadlines in Taipei, text drift and invalid metadata", () => {
  const site = [pageWith("<p data-ls-join>本期招生</p>")];
  const index = admissionIndex(site);
  const plan = (extra) => planAdmissions(site, index, { ...status, ...extra }, date);
  assert.throws(() => plan({ year: "115" }), /四位數/);
  assert.throws(() => plan({ deadline: "2027-02-29" }), /日期/);
  assert.throws(() => plan({ deadline: "2027-02-28" }), /已過/);
  assert.throws(() => plan({ masters: "ask" }), /沒有招收中/);
  assert.throws(() => plan({ masters: "omit", doctoral: "omit" }), /至少列出/);
  assert.throws(() => plan({ masters: "constructor" }), /狀態/);
  const saved = apply(site, plan({}));
  assert.deepEqual(admissionIndex(saved, taipeiDate(new Date("2027-03-15T15:59:59Z"))).issues, []);
  assert.match(admissionIndex(saved, taipeiDate(new Date("2027-03-15T16:00:00Z"))).issues[0].reason, /已過/);
  for (const [before, after] of [["招收中", "招滿了"], ["v1:", "v3:"]]) {
    const changed = [{ path: site[0].path, html: saved[0].html.replace(before, after) }];
    assert.match(admissionIndex(changed, date).issues[0].reason, /不一致/);
    const checks = checkSite({ pages: changed });
    assert.ok(checks.find((c) => c.kind === "admissions" && c.level === "warn"));
    assert.ok(healthFindings({ checks }).some((f) => f.action === "admissions"));
  }
});

const pubs = basic.filter(({ path }) => path.endsWith("publications.html"));
const sample = {
  year: "2028", authors: "Lin, A. & Lee, B.", url: "10.1234/Study.123",
  zh: { title: "2023 年的健康研究 <教材>", venue: "護理期刊" },
  en: { title: "Health in 2023", venue: "Nursing" },
};
function add(pages, values = sample) {
  const catalog = academicPapers(pages);
  const destination = catalog.destinations.find((d) => d.primary.type === "recent");
  return planPaper(pages, catalog, { destination, fields: values });
}
function reverseRecent(html) {
  return editHtml(html, (doc) => {
    const list = doc.querySelector(".pub-list:not(.pub-list--featured)");
    list.appendChild(list.firstElementChild);
  });
}

test("live intake preview addresses refer to the right element even on pages with two summaries", () => {
  const { slots } = admissionIndex(basic);
  const seen = new Set();
  for (const slot of slots) {
    const { doc } = parsePage(basic.find(page => page.path === slot.path).html);
    const el = nodeAt(doc.body, slot.at);
    assert.equal(el.textContent.trim(), slot.text);
    assert.equal(el.matches(".zone-band__desc"), slot.label === "導覽摘要");
    seen.add(slot.path + "/" + slot.at.join("."));
  }
  assert.equal(seen.size, 12);
});

test("an incomplete paper is visible in the preview only and never inherits the sample link", () => {
  const catalog = academicPapers(pubs);
  const destination = catalog.destinations.find(d => d.primary.type === "recent");
  const fields = paperFields(null);
  fields.zh.title = "健康識能 <教材>";
  fields.url = "10.1234/";
  const group = destination.zh;
  const html = pubs.find(page => page.path === group.path).html;
  const doc = parsePage(previewPaper(html, group, null, fields)).doc;
  const row = nodeAt(doc.body, group.at).firstElementChild;
  assert.ok(row.textContent.includes(fields.zh.title));
  assert.equal(row.querySelector("a[href]"), null);
  assert.equal(row.hasAttribute("data-ls-paper"), false);
  assert.equal(html.includes("健康識能"), false);
  assert.throws(() => planPaper(pubs, catalog, { destination, fields }), /四位數/);
  const planned = add(pubs).find(u => u.path === group.path);
  const visible = text => nodeAt(parsePage(text).doc.body, group.at).firstElementChild.textContent;
  assert.equal(visible(previewPaper(html, group, null, sample)), visible(planned.after));
});

test("new paper: native bilingual rows, unique stable identity, different titles, DOI and literal text", () => {
  const updates = add(pubs);
  assert.deepEqual(updates.map((x) => x.path), pubs.map((x) => x.path));
  const pages = apply(pubs, updates);
  const catalog = academicPapers(pages);
  assert.equal(catalog.papers.length, 6);
  const paper = catalog.papers.find((p) => p.primary.year === sample.year);
  assert.equal(paper.zh.key, paper.en.key);
  assert.ok(paper.zh.key);
  assert.equal(paper.zh.index, 0);
  assert.equal(paper.en.index, 0);
  assert.ok(!paper.suggested);
  assert.deepEqual(paperFields(paper), { ...sample, url: "https://doi.org/" + sample.url });
  assert.deepEqual(planPaper(pages, catalog, { paper, fields: paperFields(paper) }), []);
  assert.ok(!pages[0].html.includes("<教材>"));
  assert.deepEqual(catalog.issues, []);
  assert.throws(() => add(pages, { ...sample, url: "https://dx.doi.org/10.1234/STUDY.123", authors: "Other" }), /已有/);
  assert.throws(() => add(pages, { ...sample, url: "" }), /已有/);
});

test("a saved pair remains aligned after reordering and the original report uses the publication year", () => {
  const pages = apply(pubs, add(pubs, { ...sample, url: "" }));
  pages[1].html = reverseRecent(pages[1].html);
  const catalog = academicPapers(pages);
  const paper = catalog.papers.find((p) => p.zh?.title === sample.zh.title);
  assert.notEqual(paper.zh.index, paper.en.index);
  const fields = paperFields(paper);
  fields.en.title = "New title";
  const updates = planPaper(pages, catalog, { paper, fields });
  assert.deepEqual(updates.map((u) => u.path), ["en/publications.html"]);
  const next = apply(pages, updates);
  const result = paperIndex(next).papers.find((p) => p.year === 2028);
  assert.equal(result.zh.length, 1);
  assert.equal(result.en.length, 1);
  assert.equal(result.title, sample.zh.title);
  assert.equal(result.journal, sample.zh.venue);
  assert.match(result.en[0].text, /New title/);
  assert.deepEqual(result.flags, ["no-doi"]);
  const entries = publicationEntries(next[0].path, next[0].html);
  assert.deepEqual(entries.flatMap((g) => g.items.map((x) => x.year)), [2026, 2025, 2028, 2025, 2024, 2023]);
  const report = filterByYear(entries, 2028, 2028);
  assert.equal(report.length, 1);
  assert.equal(report[0].items.length, 1);
  assert.match(exportText(report), /\(2028\) 2023 年的健康研究 <教材> 護理期刊/);
  assert.match(exportWord("報表", report), /&lt;教材&gt;/);
  assert.doesNotMatch(exportText(report), /全文|範例/);
});

test("legacy rows need human confirmation, and a one-language edit cannot modify the other page", () => {
  const catalog = academicPapers(pubs);
  assert.equal(catalog.papers.length, 5);
  assert.equal(catalog.destinations.length, 2);
  assert.ok(catalog.papers.every((p) => p.suggested));
  const paper = catalog.papers[0];
  const fields = paperFields(paper);
  const pairOnly = planPaper(pubs, catalog, { paper, fields, confirmed: true });
  assert.equal(pairOnly.length, 2);
  assert.ok(pairOnly.every((u) => u.changes[0].paired && u.changes[0].before === u.changes[0].after));
  assert.equal(academicPapers(apply(pubs, pairOnly)).papers[0].suggested, false);
  fields.zh.title = "已校對的標題";
  assert.throws(() => planPaper(pubs, catalog, { paper, fields }), /先確認/);
  const single = { primary: paper.zh, zh: paper.zh };
  const singleEdit = planPaper(pubs, catalog, { paper: single, fields });
  assert.equal(singleEdit.length, 1);
  assert.equal(singleEdit[0].path, paper.zh.group.path);
  assert.doesNotMatch(singleEdit[0].after, /data-ls-paper/);
  const updates = planPaper(pubs, catalog, { paper, fields, confirmed: true });
  assert.equal(updates.length, 2);
  assert.equal(updates[1].changes[0].paired, true);
  const saved = academicPapers(apply(pubs, updates)).papers[0];
  assert.equal(saved.zh.title, fields.zh.title);
  assert.equal(saved.en.title, paper.en.title);
  assert.equal(saved.zh.key, saved.en.key);
  assert.equal(saved.suggested, false);
});

test("ambiguous, unsupported or stale lists never get silently paired or flattened", () => {
  const duplicate = editHtml(pubs[0].html, (doc) => {
    const list = doc.querySelector(".pub-list");
    list.appendChild(list.firstElementChild.cloneNode(true));
  });
  const unmatched = academicPapers([{ ...pubs[0], html: duplicate }, pubs[1]]).papers.filter((p) => p.primary.year === "2026");
  assert.equal(unmatched.length, 3);
  assert.ok(unmatched.every((p) => !p.en || !p.zh));
  const mixed = [{ ...pubs[0], html: pubs[0].html.replace("Lin CH, Wang HM", "<b>Lin CH</b>, Wang HM") }, pubs[1]];
  const catalog = academicPapers(mixed);
  assert.deepEqual(catalog.unsupported, [pubs[0].path]);
  assert.ok(!catalog.destinations.find((d) => d.primary.type === "featured").zh);
  const original = academicPapers(pubs);
  const paper = original.papers[0];
  assert.throws(() => planPaper(mixed, original, { paper, fields: sample, confirmed: true }), /原論文已變更/);
  assert.deepEqual(academicPapers([pageWith("<section><ol><li>A. (2024). Paper.</li></ol></section>")]).destinations, []);
});

test("single-language, mandatory fields, duplicate prevention and URL validation", () => {
  const en = [pubs[1]];
  const updates = add(en, { ...sample, zh: { title: "", venue: "" }, url: "https://example.org/paper?q=a&lang=en" });
  assert.equal(updates.length, 1);
  assert.equal(updates[0].path, "en/publications.html");
  assert.equal(academicPapers(apply(en, updates)).papers.find((p) => p.en.year === "2028").en.url, "https://example.org/paper?q=a&lang=en");
  assert.throws(() => add(pubs, { ...sample, en: { title: "Missing venue", venue: "" } }), /英文頁/);
  assert.throws(() => add(pubs, { ...sample, authors: " " }), /作者/);
  assert.throws(() => add(pubs, { ...sample, year: "24" }), /西元/);
  for (const url of ["javascript:alert(1)", "data:text/html,bad", "//example.org", "https://name:pass@example.org", "https://a b/", "10.1234/<x>"]) {
    assert.throws(() => add(pubs, { ...sample, url }), /連結|網址|DOI/);
  }
});

test("linked English drift is visible in the center, publish checks and health", () => {
  const pages = apply(pubs, add(pubs));
  pages[1].html = pages[1].html.replace(">2028</", ">2029</");
  const catalog = academicPapers(pages);
  assert.equal(catalog.issues.length, 1);
  const checks = checkSite({ pages });
  assert.equal(checks.find((c) => c.kind === "papers").total, 1);
  assert.ok(healthFindings({ checks }).some((f) => f.action === "paper-pairs"));
  const paper = catalog.papers.find((p) => p.conflict);
  const updates = planPaper(pages, catalog, { paper, fields: paperFields(paper) });
  assert.equal(updates.length, 1);
  assert.deepEqual(academicPapers(apply(pages, updates)).issues, []);
});

test("an omitted link stays hidden until filled and ordinary list operations never inherit the pairing ID", () => {
  const pages = apply(pubs, add(pubs, { ...sample, url: "" }));
  const { doc } = parsePage(pages[0].html);
  const list = publicationLists(doc)[1];
  const section = sectionElements(doc)[list.section];
  const container = nodeAt(section, list.path);
  const link = container.querySelector("a");
  assert.ok(link.hasAttribute("hidden"));
  assert.equal(link.hasAttribute("href"), false);
  const values = list.fields.map((f) => f.kind === "link" ? "10.1234/example" : "新資料");
  assert.ok(addFieldsItem(section, list.path, list.fields, values));
  assert.equal(container.children[0].hasAttribute("data-ls-paper"), false);
  assert.equal(container.children[0].querySelector("a").hasAttribute("hidden"), false);
  assert.ok(addLinkToItem(section, list.path, 1, "10.5678/new", "fields"));
  assert.equal(link.hasAttribute("hidden"), false);
  assert.ok(addItem(section, list.path, 1));
  assert.ok(container.children[1].hasAttribute("data-ls-paper"));
  assert.equal(container.children[2].hasAttribute("data-ls-paper"), false);
});

test("Cloud draft stores the whole batch separately and a concurrent edit prevents partial saves", async () => {
  const { fakeEnv } = await import("./cloud-fakes.js");
  const { createSite, commitChanges, resolveRef, getSite, publish } = await import("../cloud/src/repo.js");
  const env = fakeEnv();
  const file = (path, html) => ({ path, bytes: new TextEncoder().encode(html) });
  const author = "teacher@example.org";
  const site = await createSite(env, { slug: "academic", name: "Lab", author, message: "初始",
    files: basic.map(({ path, html }) => file(path, html)) });
  const treeFor = async (ref) => (await resolveRef(env, await getSite(env, site.id), ref)).tree;
  const baseFor = (tree) => Object.fromEntries([...tree].map(([path, entry]) => [path, entry.hash]));
  const readPages = (tree) => basic.map(({ path }) => ({ path, html: new TextDecoder().decode(env.BLOBS.store.get("b/" + tree.get(path).hash)) }));
  const original = baseFor(await treeFor("published"));
  const changes = planAdmissions(basic, admissionIndex(basic), status, date);
  const proposed = apply(basic, changes);
  const next = apply(proposed, add(proposed));
  const batch = { files: next.map(({ path, html }) => file(path, html)), base: original, author, message: "更新招生與論文" };
  const saved = await commitChanges(env, site.id, batch);
  assert.equal(saved.changed.length, 10);
  assert.deepEqual(baseFor(await treeFor("published")), original);
  const draft = await treeFor("draft");
  assert.deepEqual(readPages(draft), next);
  assert.equal(admissionIndex(readPages(draft), date).fields.masters, "open");
  assert.equal(academicPapers(readPages(draft)).papers.length, 6);
  await publish(env, site.id, saved.commit.id, { actor: author });
  assert.deepEqual(readPages(await treeFor("published")), next);
  await commitChanges(env, site.id, { author: "editor@example.org", message: "其他修改", files: [file("contact.html", "other")] });
  const concurrent = baseFor(await treeFor("draft"));
  await assert.rejects(commitChanges(env, site.id, { ...batch, base: baseFor(draft), files: basic.map(({ path, html }) => file(path, html)) }),
    (error) => error.status === 409);
  assert.deepEqual(baseFor(await treeFor("draft")), concurrent);
  assert.deepEqual(readPages(await treeFor("published")), next);
});

test("whole legacy citations are searchable in the hub, protected against duplicate DOIs, and left intact", () => {
  const original = pageWith('<section class="section"><h2>著作</h2><ol class="pub-list"><li><span class="num">1.</span> ' +
    '<span class="cite"><strong>Lin SM</strong> (2025). A study of the care of older adults. <em>Advanced Nursing</em>, 8, 1-4. ' +
    '<a href="https://doi.org/10.1234/study.123">DOI</a></span></li></ol></section>', "conferences.html");
  const pages = [...pubs, original];
  const { citations, unsupported } = academicPapers(pages);
  assert.equal(citations.length, 1);
  assert.equal(citations[0].section, 0);
  assert.equal(citations[0].path, original.path);
  assert.equal(citations[0].year, 2025);
  assert.deepEqual(unsupported, []);
  assert.throws(() => add(pages), /引用清單已有相同 DOI/);
  assert.equal(apply(pages, add(pages, { ...sample, url: "" }))[2].html, original.html);
});

test("second visit after a deadline: only open programmes end, the saved page stays intact until confirmation", () => {
  const saved = apply(basic, planAdmissions(basic, admissionIndex(basic, date), status, date));
  const today = "2027-03-16";
  const index = admissionIndex(saved, today);
  const { doc } = parsePage(saved[0].html);
  assert.equal(expiredIntake(doc, status.deadline), "");
  assert.equal(expiredIntake(doc, today), status.deadline);
  assert.equal(expiredIntake(null, today), "");
  assert.equal(expiredIntake(parsePage(saved[0].html.replaceAll("v1:", "v9:")).doc, today), "");
  assert.equal(index.issues.filter((i) => i.kind === "expired").length, 1);
  const closed = endIntake(index.fields);
  assert.equal(closed.masters, "ended");
  assert.equal(closed.doctoral, "closed");
  assert.equal(closed.assistant, "omit");
  assert.equal(closed.year, status.year);
  assert.equal(closed.deadline, "");
  assert.equal(endIntake({ ...closed, assistant: "ask" }).assistant, "ask");
  assert.equal(endIntake({ ...closed, assistant: "open" }).assistant, "ended");
  assert.equal(index.fields.masters, "open");
  assert.equal(index.fields.deadline, status.deadline);
  const updates = planAdmissions(saved, index, closed, today);
  assert.equal(updates.length, 10);
  assert.equal(expiredIntake(parsePage(saved[0].html).doc, today), status.deadline);
  const next = apply(saved, updates);
  const result = admissionIndex(next, today);
  assert.deepEqual(result.issues, []);
  assert.equal(result.fields.zh, "2027 學年度｜碩士班本期已截止、博士班暫停招收");
  assert.equal(result.fields.en, "2027 intake · Master’s: applications closed · PhD: closed");
  assert.ok(next.every((page) => !expiredIntake(parsePage(page.html).doc, today)));
});

test("release compares pinned content by page and language, preserving all twelve repeated locations", () => {
  const updates = planAdmissions(basic, admissionIndex(basic, date), status, date);
  const report = academicRelease(updates);
  assert.equal(report.length, 1);
  const [{ kind, before, after, pageCount }] = report;
  assert.equal(kind, "admissions");
  assert.equal(pageCount, 10);
  for (const groups of [before, after]) {
    assert.equal(groups.length, 2);
    for (const item of groups) {
      assert.equal(item.locations.length, 6);
      assert.equal(new Set(item.locations.map((l) => l.path)).size, 5);
      assert.ok(item.locations.every((l) => l.path.startsWith("en/") === (item.lang === "en")));
    }
  }
  for (const item of after) assert.equal(item.text, admissionText(status, item.lang));
  // Dropping one of two identical fields must still show up.
  const original = pageWith("<p data-ls-join>招生</p><p data-ls-join>招生</p>");
  const revision = { path: original.path, before: original.html, after: original.html.replace(" data-ls-join", "") };
  const [removed] = academicRelease([revision]);
  assert.equal(removed.before[0].locations.length, 1);
  assert.deepEqual(removed.after, []);
  assert.deepEqual(publishedExamples([removed], "https://sites.example/lab/"), []);
  assert.deepEqual(academicRelease(updates.map((u) => ({
    ...u, before: u.after.replaceAll(/ data-ls-intake="[^"]+"/g, ""),
  }))), []);
});

test("release reports additions, edits and deleted publication pages, ignoring only a reorder or pairing change", () => {
  const updates = add(pubs);
  const report = academicRelease(updates);
  const [{ kind, before, after, pageCount }] = report;
  assert.equal(kind, "papers");
  assert.equal(pageCount, 2);
  assert.deepEqual(before, []);
  assert.equal(after.length, 2);
  assert.match(after[0].text, /健康研究 <教材>/);
  assert.match(after[1].text, /Health in 2023/);
  assert.match(after[0].text, /doi\.org\/10\.1234\/Study\.123/);
  const [zh, en] = updates;
  assert.deepEqual(academicRelease([{ ...zh, before: reverseRecent(zh.after) }]), []);
  assert.deepEqual(academicRelease([{ ...en, before: en.after.replace(/ data-ls-paper="[^"]+"/, "") }]), []);
  const [edit] = academicRelease([{ path: en.path, before: en.after, after: en.after.replace("Health in 2023", "Updated title") }]);
  assert.equal(edit.pageCount, 1);
  assert.match(edit.before[0].text, /Health in 2023/);
  assert.match(edit.after[0].text, /Updated title/);
  const removal = academicRelease([{ path: zh.path, before: zh.after, after: null }]);
  assert.deepEqual(removal.map((r) => r.kind), ["admissions", "papers"]);
  const deleted = removal.find((r) => r.kind === "papers");
  assert.equal(deleted.before.length, 6);
  assert.deepEqual(deleted.after, []);
  assert.equal(academicRelease([{ path: en.path, before: null, after: en.after }]).find((r) => r.kind === "papers").after.length, 6);
});

test("published examples choose only changed public pages with a usable site URL and a safe relative path", () => {
  const url = "https://sites.example/lab";
  const report = academicRelease(planAdmissions(basic, admissionIndex(basic, date), status, date)).concat(academicRelease(add(pubs)));
  const names = ["contact.html", "en/contact.html", "publications.html", "en/publications.html"];
  assert.deepEqual(publishedExamples(report, url).map((x) => x.href), names.map((name) => url + "/" + name));
  assert.deepEqual(publishedExamples(report, null), []);
  assert.deepEqual(publishedExamples(report, "javascript:alert(1)"), []);
  const revision = { before: "", after: pageWith("<p data-ls-join>招生</p>").html };
  const one = academicRelease([{ path: "新 生.html", ...revision }]);
  assert.equal(publishedExamples(one.concat(one), url + "/").length, 1);
  assert.equal(publishedExamples(one, url + "/")[0].href, url + "/" + encodeURIComponent("新 生.html"));
  for (const path of ["../unrelated.html", "//elsewhere.example/page.html", "/index.html"]) {
    assert.deepEqual(publishedExamples(academicRelease([{ path, ...revision }]), url), []);
  }
});

const previewSource = {
  readText: async (path) => read(path),
  readBlob: async (path) => new Blob([read(path)]),
};
test("read-only preview locates the exact admission or publication, without changing export or editor markup", async () => {
  const cache = createPreviewCache();
  const updates = [...planAdmissions(basic, admissionIndex(basic, date), status, date), ...add(pubs)];
  for (const update of updates) {
    const options = { source: previewSource, cache, pagePath: update.path };
    for (const change of update.changes) {
      for (const version of ["before", "after"]) {
        const { srcdoc, missing } = await buildPreview({ ...options, html: update[version], reviewTarget: change.target });
        const { doc } = parsePage(srcdoc);
        assert.deepEqual(missing, []);
        assert.equal(doc.querySelectorAll("[data-ls-review]").length, 1);
        const marker = doc.querySelector("[data-ls-review]");
        if (change.target.row != null) {
          const title = marker.querySelector(".pub__title").textContent;
          const expected = update.path.startsWith("en/") ? sample.en.title : sample.zh.title;
          assert.equal(title === expected, version === "after");
        } else assert.equal(marker.textContent, change[version]);
        assert.equal(doc.querySelector("#labsite-bridge"), null);
        assert.equal(doc.querySelector("[data-ls-text]"), null);
        assert.doesNotMatch(update[version], /data-ls-review/);
      }
    }
  }
  const { srcdoc } = await buildPreview({ source: previewSource, cache, pagePath: updates[0].path, html: updates[0].after });
  assert.match(srcdoc, /id="labsite-bridge"/);
  assert.doesNotMatch(srcdoc, /data-ls-review/);
});

test("review blocks third-party services and preserves local styling after font imports with semicolons", async () => {
  const { path, html } = pageWith('<p data-ls-join>招收中</p><iframe src="https://example.com"></iframe>' +
    '<script src="https://example.com/remote.js"></script><p data-ls-review>舊標記</p>');
  const before = html.replace("<head>", '<head><meta http-equiv="Refresh" content="2"><base href="https://example.com">' +
    '<link rel="stylesheet" href="custom.css">');
  const source = { readText: async (path) => {
    assert.equal(path, "custom.css");
    return '@import url("https://fonts.example/css?q=400;500;700");\n:root{--brand:#805c28}';
  } };
  const options = { source, cache: createPreviewCache(), pagePath: path, html: before };
  const { srcdoc } = await buildPreview({ ...options, reviewTarget: { at: [0] } });
  const { doc } = parsePage(srcdoc);
  assert.equal(doc.querySelector("iframe, base, meta[http-equiv=Refresh], script[src]"), null);
  assert.equal(doc.querySelectorAll("[data-ls-review]").length, 1);
  assert.equal(doc.querySelector("[data-ls-review]").textContent, "招收中");
  const policy = doc.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /form-action 'none'/);
  assert.doesNotMatch(srcdoc, /fonts\.example|500;700/);
  assert.match(srcdoc, /:root\{--brand:#805c28\}/);
  for (const at of [[99], null, []]) {
    await assert.rejects(buildPreview({ ...options, reviewTarget: { at } }), /無法定位/);
  }
});
