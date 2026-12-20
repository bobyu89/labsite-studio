// 研究平台整合: SiteData from the lab platform mapped into the two real
// site structures (宋老師: citation lists, member cards, PI blocks; 賀老師:
// a publication data file), idempotent syncs, consent withdrawal reaching the
// published site, the hourly rule, SSO, and everything hidden without the binding.
import "./dom.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { fakeLabPlatform } from "../cloud/dev/platformFake.js";
import { enc, dec } from "../cloud/src/bytes.js";
import { createSite, expectedVersion, getSite, resolveRef, addMember, commitChanges, publish, getSettings, getCommit } from "../cloud/src/repo.js";
import { createApp } from "../cloud/src/api.js";
import { runSync, syncAllPlatform, previewSync, safeNext, ssoResponse, platformAvailable } from "../cloud/src/platform.js";
import { _resetCertCache } from "../cloud/src/auth.js";
import { planSync, cleanSiteData, apaAuthors, formatPub } from "../src/site/platformSync.js";
import { roundTrip } from "../src/site/page.js";

const T0 = 1_780_000_000_000;
const HOUR = 3600 * 1000;
const jsonReq = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/* ------------------------------------------------------------ fixtures */
// The shapes of the two real sites (sung-lab-website, ycho-lab-website), cut down.
const head = (title) => `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
</head>
<body>
  <section class="section section--pink page-hero">
    <div class="container page-hero__inner reveal">
      <h1 class="page-hero__title">${title}</h1>
    </div>
  </section>
`;
const foot = `
  <script src="js/data.js"></script>
</body>
</html>
`;
const icon = `<span class="section-header__icon">
            <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
              <defs>
                <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#4568C8"/></linearGradient>
              </defs>
              <path d="M12 1.8l8.4 4.85" fill="none" stroke="url(#g)"/>
            </svg>
          </span>`;
const cite = (n, html) => `        <li class="pub-item">
          <span class="pub-item__index">${n}.</span>
          <p class="pub-item__text">${html}</p>
        </li>
`;
const pubList = (start, items) => `      <ol class="pub-list reveal"${start > 1 ? ` start="${start}"` : ""}>
${items.map((h, i) => cite(start + i, h)).join("")}      </ol>
`;
const SUNG_EN_1 = `<strong>Sung, C. M.</strong>, Chen, R., &amp; Chou, K. R. (2026). Comparative effectiveness of recreational therapies on cognition in dementia: A network meta-analysis. <em>International Journal of Nursing Studies</em>, 180, 105553. <a class="doi" href="https://pubmed.ncbi.nlm.nih.gov/42114453/" target="_blank" rel="noopener noreferrer">PubMed</a> <a class="doi" href="https://doi.org/10.1016/j.ijnurstu.2026.105553" target="_blank" rel="noopener noreferrer">DOI</a>`;
const SUNG_EN_2 = `Octary, T., <strong>Sung, C. M.</strong>, &amp; Chou, K. R. (2024). Global prevalence of falls in older adults with dementia: implications for nursing. <em>Journal of Nursing Scholarship</em>, 57(4), 678-694. <a class="doi" href="https://doi.org/10.1111/jnu.70012" target="_blank" rel="noopener noreferrer">DOI</a>`;
const SUNG_ZH_1 = `<strong>宋建美</strong>、周桂如（2022）．高齡者認知訓練之成效探討與臨床應用．<em>護理雜誌</em>，69(2)，10-20。`;
const SUNG_CONF = `<strong>Sung, C. M.</strong>, Chen, C. Y., &amp; Chang, C. Y. (2025, Aug). The impact of 3D-printed catheter models on discharge education for cancer patients. AMEE, Barcelona.`;
const sungPubPage = (title, h1, h2, a, b) =>
  head(title) +
  `
  <section class="section">
    <div class="container">
      <div class="section-header reveal">
        <h2 class="section-header__title">
          ${icon}
          ${h1}
        </h2>
      </div>

${pubList(1, a)}
      <h3 class="pub-section-title reveal">${h2}</h3>
${pubList(a.length + 1, b)}    </div>
  </section>
` +
  foot;
const card = (initial, name, role, lines) => `        <div class="card member-card reveal" data-reveal-group="members">
          <div class="member-card__head">
            <span class="avatar member-card__avatar">${initial}</span>
            <div>
              <h3 class="member-card__name">${name}</h3>
              <p class="member-card__role">${role}</p>
            </div>
          </div>
          <div class="member-card__block">
            <h4>學經歷</h4>
            <ul>
${lines.map((l) => `              <li>${l}</li>\n`).join("")}            </ul>
          </div>
        </div>
`;
const sungMembers = (title, team, cards) =>
  head(title) +
  `
  <section class="section">
    <div class="container">
      <div class="section-header reveal">
        <h2 class="section-header__title">
          ${team}
        </h2>
      </div>

      <div class="member-grid">
${cards.join("")}      </div>
    </div>
  </section>
` +
  foot;
const sungPi = (lang) =>
  head(lang === "en" ? "Principal Investigator" : "主持人") +
  `
  <section class="section">
    <div class="container">
      <div class="card member-intro reveal">
        <div class="member-intro__avatar-wrap">
          <img class="avatar member-intro__avatar" src="assets/members/pi.jpg" alt="PI">
          <h3 class="member-intro__name">${lang === "en" ? "Chien-Mei Sung" : "宋建美 助理教授"}</h3>
          <p class="member-intro__role">${lang === "en" ? "Assistant Professor" : "Chien-Mei Sung"}</p>
        </div>
        <div class="member-intro__body">
          <div class="member-intro__block">
            <h3>${lang === "en" ? "Current Position" : "現職"}</h3>
            <p class="member-intro__current">${lang === "en" ? "Assistant Professor" : "國防醫學大學護理學院 助理教授"}</p>
          </div>

          <div class="member-intro__block">
            <h3>${lang === "en" ? "Education" : "學歷"}</h3>
            <ul class="member-intro__list">
              <li>${lang === "en" ? "PhD in Nursing, Taipei Medical University" : "臺北醫學大學護理學系 博士"}</li>
              <li>${lang === "en" ? "BSN, Fu Jen Catholic University" : "輔仁大學護理學系 學士"}</li>
            </ul>
          </div>

          <div class="member-intro__block">
            <h3>${lang === "en" ? "Expertise" : "專長"}</h3>
            <div class="specialty-chips">
              <span class="chip"><strong>${lang === "en" ? "Critical Care" : "急重症護理"}</strong></span>
              <span class="chip"><strong>${lang === "en" ? "Gerontology" : "高齡照護"}</strong></span>
            </div>
          </div>

          <div class="member-intro__block">
            <h3>${lang === "en" ? "Contact" : "聯絡方式"}</h3>
            <ul class="member-intro__list">
              <li>${lang === "en" ? "Phone" : "電話"}：02-87923100 分機 18765</li>
              <li>Email：<a href="mailto:old@example.org" style="color: var(--pink-deep);">old@example.org</a></li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  </section>
` +
  foot;

const sungFiles = () => ({
  "index.html": head("宋建美老師研究室") + foot,
  "publications.html": sungPubPage("成果發表", "期刊論文", "中文期刊", [SUNG_EN_1, SUNG_EN_2], [SUNG_ZH_1]),
  "en/publications.html": sungPubPage("Publications", "Journal Articles", "Articles in Chinese", [SUNG_EN_1, SUNG_EN_2], [SUNG_ZH_1]),
  "conferences.html": sungPubPage("研討會論文", "研討會論文", "中文研討會", [SUNG_CONF], [`<strong>宋建美</strong>（2023，5月）．中文研討會的一篇摘要題目寫在這裡．台灣護理學會年會，台北。`]),
  "en/conferences.html": sungPubPage("Conference Papers", "Conference Papers", "Conference Papers in Chinese", [SUNG_CONF], [`<strong>宋建美</strong>（2023，5月）．中文研討會的一篇摘要題目寫在這裡．台灣護理學會年會，台北。`]),
  "members.html": sungMembers("團隊成員", "研究團隊", [card("游", "游明勳", "碩士班研究生", ["基隆長庚醫院內科病房護理師", "碩士班二年級"]), card("李", "李妍鋅", "碩士班研究生", ["護理之家護理師"])]),
  "en/members.html": sungMembers("Members", "Research Team", [card("Y", "Ming-Hsun Yu", "Master's Student", ["Registered nurse"]), card("L", "Yen-Hsin Lee", "Master's Student", ["Nurse"])]),
  "pi.html": sungPi("zh"),
  "en/pi.html": sungPi("en"),
  "js/data.js": 'const SITE = { name: "宋建美老師研究室" };\n',
});

const NSTC = {
  lastSync: "2026-11-16",
  publications: [
    { date: "2026-10", type: "期刊論文", title: "Advancing elderly- and dementia-friendly care through innovative nursing education", authors: "Yung-Chieh Ching, Yen-Chung Ho", venue: "International Journal of Gerontology" },
    { date: "2025-07", type: "研討會論文", title: "AI-guided psychodrama materials for psychiatric nursing", authors: "Yen-Chung Ho, Chien Mei Sung", venue: "" },
  ],
  projects: [],
};
const ychoMembers = (en) =>
  head(en ? "Members" : "團隊成員") +
  `
  <section class="section">
    <div class="container">
      <div class="section-header reveal">
        <h2 class="section-header__title">${en ? "Principal Investigator" : "實驗室主持人"}</h2>
      </div>
      <div class="card member-intro reveal">
        <div class="member-intro__avatar-wrap">
          <h3 class="member-intro__name">${en ? "Yen-Chung Ho" : "賀彥中 助理教授"}</h3>
        </div>
        <div class="member-intro__body">
          <div class="member-intro__block">
            <h3>${en ? "Expertise" : "專長"}</h3>
            <div class="specialty-chips">
              <span class="chip"><strong>${en ? "Smart Health" : "智慧醫療"}</strong></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="section section--tint">
    <div class="container">
      <div class="section-header reveal">
        <h2 class="section-header__title">${en ? "Research Team" : "研究團隊"}</h2>
      </div>
      <div class="member-grid">
        <div class="card member-card reveal" data-reveal-group="members">
          <div class="member-card__head">
            <span class="avatar member-card__avatar">${en ? "Y" : "游"}</span>
            <div>
              <h3 class="member-card__name">${en ? "Ming-Hsun Yu" : "游明勳"}</h3>
              <p class="member-card__role">${en ? "Master's Student" : "碩士班研究生"}</p>
            </div>
          </div>
          <div class="member-card__block">
            <h4>${en ? "Thesis" : "論文題目"}</h4>
            <p>${en ? "A thesis title" : "論文題目寫在這裡"}</p>
          </div>
          <div class="member-card__block">
            <h4>${en ? "Research Summary" : "研究簡介"}</h4>
            <p>${en ? "Summary" : "研究簡介寫在這裡"}</p>
          </div>
        </div>
      </div>
    </div>
  </section>
` +
  foot;
const ychoPubs = (en) =>
  head(en ? "Publications" : "成果發表") +
  `
  <section class="section">
    <div class="container">
      <ol class="pub-list reveal" id="journal-list"></ol>
      <h3 class="pub-section-title reveal">${en ? "Conference Papers" : "研討會論文"}</h3>
      <ol class="pub-list reveal" id="conf-list"></ol>
    </div>
  </section>
` +
  foot;
const ychoFiles = () => ({
  "index.html": head("賀彥中老師實驗室") + foot,
  "publications.html": ychoPubs(false),
  "en/publications.html": ychoPubs(true),
  "members.html": ychoMembers(false),
  "en/members.html": ychoMembers(true),
  "data/nstc.json": JSON.stringify(NSTC, null, 2) + "\n",
  "js/data.js": "const SITE = {};\n",
});

const teacher = (over = {}) => ({
  name: "宋建美",
  name_en: "Chien-Mei Sung",
  title: "助理教授",
  title_en: "Assistant Professor",
  bio: null,
  bio_en: null,
  expertise: ["急重症護理", "高齡照護", "護理資訊"],
  expertise_en: ["Critical Care", "Gerontology", "Nursing Informatics"],
  education: [
    { period: "2012–2017", text: "臺北醫學大學護理學系 博士", text_en: "PhD in Nursing, Taipei Medical University" },
    { period: "", text: "輔仁大學護理學系 學士", text_en: "BSN, Fu Jen Catholic University" },
  ],
  experience: [],
  email_public: "sung@example.org",
  phone: "02-87923100 分機 18765",
  office: null,
  orcid: null,
  ...over,
});
const P_NEW = { id: "p-new", kind: "journal", kind_label: "期刊論文", title: "Nurse-led telehealth for older adults with heart failure: a randomized controlled trial", authors: "Sung CM, Chen R, Chou KR", venue: "Journal of Advanced Nursing", year: 2025, volume: "81", issue: "4", pages: "100-110", doi: "10.1111/jan.99999", url: null, status: "published", published_on: "2025-05-01" };
const P_ZH = { id: "p-zh", kind: "journal", kind_label: "期刊論文", title: "護理人員數位素養之橫斷性研究與相關因素探討", authors: "宋建美, 周桂如", venue: "護理雜誌", year: 2024, volume: "71", issue: "5", pages: "46-57", doi: null, url: null, status: "published", published_on: null };
const P_CONF = { id: "p-conf", kind: "conference", kind_label: "研討會論文", title: "Simulation debriefing and clinical judgment of nursing students", authors: "Sung CM", venue: "International Nursing Research Congress", year: 2026, volume: null, issue: null, pages: null, doi: null, url: null, status: "published", published_on: "2026-07-20" };
// Already on the site (same DOI): must not be added twice.
const P_OLD = { id: "p-old", kind: "journal", kind_label: "期刊論文", title: "Comparative effectiveness of recreational therapies", authors: "Sung CM", venue: "IJNS", year: 2026, volume: null, issue: null, pages: null, doi: "10.1016/j.ijnurstu.2026.105553", url: null, status: "published", published_on: null };
const M_PHD = { id: "m-phd", name: "林新生", name_en: "Hsin-Sheng Lin", level: "phd", level_label: "博士班研究生", level_label_en: "PhD Student", research_direction: "智慧照護與長期照顧", research_direction_en: "Smart long-term care", joined_year: 2025, graduated_year: null, current: true };
const M_YU = { id: "m-yu", name: "游明勳", name_en: "Ming-Hsun Yu", level: "master", level_label: "碩士班研究生", level_label_en: "Master's Student", research_direction: null, research_direction_en: null, joined_year: 2024, graduated_year: null, current: true };
const M_ALUM = { id: "m-alum", name: "陳畢業", name_en: "Bi-Ye Chen", level: "master", level_label: "碩士", level_label_en: "Master", research_direction: null, research_direction_en: null, joined_year: 2020, graduated_year: 2023, current: false };
const siteData = (over = {}) => ({ version: 1, generated_at: "2026-12-01T00:00:00Z", teacher: teacher(), publications: [P_CONF, P_NEW, P_ZH, P_OLD], members: [M_PHD, M_YU, M_ALUM], ...over });

const textsOf = (files) => ({ ...files });
const files = (obj) => Object.entries(obj).map(([p, t]) => ({ path: p, bytes: enc.encode(t) }));
const readAt = async (env, site, file, ref = "draft") => {
  const { tree } = await resolveRef(env, await getSite(env, site.id), ref);
  const e = tree.get(file);
  return e ? dec.decode(env.BLOBS.store.get("b/" + e.hash)) : null;
};
// Lines of `a` that are not in `b` (counted as a multiset): what an edit rewrote or removed.
const lineCount = (a, b) => {
  const left = new Map();
  for (const l of b.split("\n")) left.set(l, (left.get(l) || 0) + 1);
  let n = 0;
  for (const l of a.split("\n")) {
    if (left.get(l)) left.set(l, left.get(l) - 1);
    else n++;
  }
  return n;
};

/* ---------------------------------------------------------- pure parts */
test("platform data: cleaned to the contract, PubMed authors written in APA", () => {
  assert.throws(() => cleanSiteData({ version: 2 }), /版本/);
  const d = cleanSiteData({ ...siteData(), publications: [{ id: "x", title: "T", doi: "https://doi.org/10.1/abc" }, { title: "no id" }], members: [{ id: "a", name: "甲", level: "weird" }] });
  assert.equal(d.publications.length, 1);
  assert.equal(d.publications[0].doi, "10.1/abc");
  assert.equal(d.members[0].level, "other");
  assert.equal(d.members[0].current, true);
  assert.equal(apaAuthors("Sung CM, Lin CH, Ho YC"), "Sung, C. M., Lin, C. H., & Ho, Y. C.");
  assert.equal(apaAuthors("Yen-Chung Ho, Chien Mei Sung"), "Yen-Chung Ho, Chien Mei Sung", "other styles are kept");
  assert.equal(formatPub(P_NEW).text, "Sung, C. M., Chen, R., & Chou, K. R. (2025). Nurse-led telehealth for older adults with heart failure: a randomized controlled trial. Journal of Advanced Nursing, 81(4), 100-110.");
  assert.equal(formatPub(P_ZH).text, "宋建美、周桂如（2024）．護理人員數位素養之橫斷性研究與相關因素探討．護理雜誌，71(5)，46-57。");
  assert.match(formatPub({ ...P_NEW, year: null, status: "accepted" }).text, /\(in press\)/);
});

test("宋老師's structure: papers into the right list on both pages, members and profile blocks", () => {
  const texts = sungFiles();
  const r = planSync({ texts: textsOf(texts), data: cleanSiteData(siteData()), map: {}, mode: "manual" });
  const t = { ...texts, ...r.texts };

  // A journal paper in English: top of 2025 in 期刊論文, after the 2026 one, bold name, DOI link.
  const pub = t["publications.html"];
  assert.ok(pub.includes(`<p class="pub-item__text"><strong>Sung, C. M.</strong>, Chen, R., &amp; Chou, K. R. (2025). Nurse-led telehealth for older adults with heart failure: a randomized controlled trial. <em>Journal of Advanced Nursing</em>, 81(4), 100-110. <a class="doi" href="https://doi.org/10.1111/jan.99999" target="_blank" rel="noopener noreferrer">DOI</a></p>`));
  assert.ok(pub.indexOf("ijnurstu.2026") < pub.indexOf("jan.99999") && pub.indexOf("jan.99999") < pub.indexOf("jnu.70012"), "newest first");
  assert.match(pub, /<span class="pub-item__index">2\.<\/span>\s*<p class="pub-item__text"><strong>Sung, C\. M\.<\/strong>, Chen, R\., &amp; Chou/, "numbered again");
  assert.match(pub, /<ol class="pub-list reveal" start="4">/, "the next list's numbering moved on");
  // The Chinese paper in 中文期刊, with the Chinese name bold.
  assert.ok(pub.includes("<strong>宋建美</strong>、周桂如（2024）．護理人員數位素養之橫斷性研究與相關因素探討．<em>護理雜誌</em>，71(5)，46-57。"));
  assert.ok(pub.indexOf("數位素養") > pub.indexOf("中文期刊"));
  // The same on the English page; the conference paper on the conference pages.
  assert.ok(t["en/publications.html"].includes("jan.99999") && t["en/publications.html"].includes("數位素養"));
  assert.ok(t["conferences.html"].includes("Simulation debriefing") && t["en/conferences.html"].includes("Simulation debriefing"));
  assert.ok(!t["conferences.html"].slice(t["conferences.html"].indexOf("中文研討會")).includes("Simulation debriefing"), "an English paper never goes into the Chinese list");
  // Already listed (same DOI): not twice.
  assert.equal(t["publications.html"].split("ijnurstu.2026.105553").length - 1, 1);
  // Every other line of the pages is as it was.
  // Two entries added; of the old lines only the next list's start attribute is rewritten.
  assert.equal(lineCount(texts["publications.html"], t["publications.html"]), 1, "every other line of the page stays");
  assert.equal(r.counts.added, 4, "counted per paper and person, not per page: 3 papers, 1 student");
  assert.equal(r.counts.updated, 3, "學歷, 專長, 聯絡");

  // Members: the new PhD student at the end, a copy of a card with only their words.
  const m = t["members.html"];
  assert.match(m, /<span class="avatar member-card__avatar">林<\/span>\s*<div>\s*<h3 class="member-card__name">林新生<\/h3>\s*<p class="member-card__role">博士班研究生<\/p>/);
  assert.match(m, /<h4>研究方向<\/h4>\s*<ul>\s*<li>智慧照護與長期照顧<\/li>\s*<\/ul>/);
  assert.ok(!m.slice(m.indexOf("林新生")).includes("護理之家"), "nothing of the copied card is left");
  assert.match(t["en/members.html"], /member-card__avatar">L<\/span>[\s\S]*Hsin-Sheng Lin[\s\S]*PhD Student[\s\S]*Research Focus[\s\S]*Smart long-term care/);
  assert.equal(m.split("游明勳").length - 1, 1, "a student already on the site (entered by hand) is left alone");
  assert.equal(r.map.members["m-yu"].owned, false);
  assert.equal(r.map.members["m-phd"].owned, true);
  assert.ok(r.suggestions.some((s) => /畢業成員/.test(s)), "no 畢業成員 list: the graduate is a suggestion");

  // Profile: 學歷 / 專長 / 聯絡 next to the teacher's name; 現職 is left alone.
  const pi = t["pi.html"];
  assert.match(pi, /<li>臺北醫學大學護理學系 博士（2012–2017）<\/li>\s*<li>輔仁大學護理學系 學士<\/li>/);
  assert.match(pi, /<span class="chip"><strong>護理資訊<\/strong><\/span>/);
  assert.match(pi, /<a href="mailto:sung@example.org" style="color: var\(--pink-deep\);">sung@example.org<\/a>/);
  assert.ok(pi.includes("國防醫學大學護理學院 助理教授"));
  assert.match(t["en/pi.html"], /PhD in Nursing, Taipei Medical University \(2012–2017\)/);
  assert.deepEqual(
    r.changes.filter((c) => c.kind === "profile").map((c) => c.where + "：" + c.title).sort(),
    ["主持人（英文）：Contact", "主持人（英文）：Education", "主持人（英文）：Expertise", "主持人：學歷", "主持人：專長", "主持人：聯絡方式"],
  );

  // A second run changes nothing.
  const again = planSync({ texts: t, data: cleanSiteData(siteData()), map: r.map, mode: "manual" });
  assert.deepEqual(again.texts, {});
  assert.deepEqual(again.counts, { added: 0, updated: 0, removed: 0 });
});

test("賀老師's structure: papers go into the publication data file once for both languages", () => {
  const texts = ychoFiles();
  const data = cleanSiteData(siteData({ teacher: teacher({ name: "賀彥中", name_en: "Yen-Chung Ho", expertise: ["智慧醫療", "數位心理健康"], expertise_en: ["Smart Health", "Digital Mental Health"], education: [] }), publications: [P_NEW, { ...P_CONF, title: "AI-guided psychodrama materials for psychiatric nursing" }] }));
  const r = planSync({ texts, data, map: {}, mode: "manual" });
  const nstc = JSON.parse(r.texts["data/nstc.json"]);
  assert.equal(nstc.publications[0].date, "2026-10", "newest first: the 2025 paper goes after the 2026 one");
  assert.deepEqual(nstc.publications[1], { date: "2025-05", type: "期刊論文", title: P_NEW.title, authors: "Sung CM, Chen R, Chou KR", venue: "Journal of Advanced Nursing, 81(4), 100-110", doi: "10.1111/jan.99999" });
  assert.equal(nstc.publications.length, 3, "the conference paper is there already (same title)");
  assert.equal(r.texts["data/nstc.json"], JSON.stringify(nstc, null, 2) + "\n", "same formatting as the file had");
  assert.ok(!r.texts["publications.html"] && !r.texts["en/publications.html"], "pages rendered from the file are not touched");
  // The team list, not the PI's block, takes the new student; 研究簡介 carries the direction.
  const m = r.texts["members.html"];
  assert.match(m, /林新生[\s\S]*<h4>研究簡介<\/h4>\s*<p>智慧照護與長期照顧<\/p>/);
  assert.ok(!m.slice(m.indexOf("林新生")).includes("論文題目"));
  assert.match(m, /<span class="chip"><strong>數位心理健康<\/strong><\/span>/, "專長 next to the PI's name");
  assert.deepEqual(planSync({ texts: { ...texts, ...r.texts }, data, map: r.map, mode: "manual" }).texts, {});
});

test("sync only updates its own entries: changed on the platform → updated; deleted by the teacher → stays deleted", () => {
  const texts = sungFiles();
  const data = cleanSiteData(siteData());
  const first = planSync({ texts, data, map: {}, mode: "manual" });
  let t = { ...texts, ...first.texts };
  // The platform corrects the pages of the paper.
  const fixed = cleanSiteData(siteData({ publications: [P_CONF, { ...P_NEW, pages: "100-118" }, P_ZH, P_OLD] }));
  const second = planSync({ texts: t, data: fixed, map: first.map, mode: "hourly" });
  assert.deepEqual(Object.keys(second.texts).sort(), ["en/publications.html", "publications.html"]);
  assert.equal(second.counts.updated, 1, "one paper, on two pages");
  t = { ...t, ...second.texts };
  assert.ok(t["publications.html"].includes("81(4), 100-118.") && !t["publications.html"].includes("100-110"));
  assert.equal(t["publications.html"].split("jan.99999").length - 1, 1);
  // The teacher deletes it from the Chinese page; the platform changes it again.
  t["publications.html"] = texts["publications.html"];
  const third = planSync({ texts: t, data: cleanSiteData(siteData({ publications: [P_CONF, { ...P_NEW, pages: "1-2" }, P_ZH, P_OLD] })), map: second.map, mode: "hourly" });
  assert.ok(!third.texts["publications.html"], "not put back on the page it was deleted from");
  // Hourly runs leave the profile alone until it changed on the platform.
  assert.ok(!Object.keys(third.texts).some((p) => p.endsWith("pi.html")));
});

/* --------------------------------------------------------------- cloud */
async function world({ data = siteData(), siteFiles = sungFiles(), binding = true } = {}) {
  const platform = fakeLabPlatform({ "sung@lab.tw": data });
  const env = fakeEnv(binding ? { LAB_PLATFORM: platform } : {});
  const site = await createSite(env, { slug: "sung", name: "宋老師研究室", files: files(siteFiles), author: "admin@lab.tw", message: "初始匯入", now: T0 });
  await addMember(env, site.id, "sung@lab.tw", "admin@lab.tw");
  const app = createApp();
  const as = (email) => ({ ...env, DEV_USER_EMAIL: email });
  const call = async (method, url, body, email = "admin@lab.tw") => {
    const res = await app.request("http://localhost" + url, body ? jsonReq(method, body) : { method }, as(email));
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { env, site, platform, app, call };
}

test("admin links a site to a platform teacher, tests the connection; teachers cannot", async () => {
  const { env, site, call } = await world();
  assert.equal((await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "sung@lab.tw" }, "sung@lab.tw")).status, 403);
  const test1 = await call("POST", "/api/admin/platform/test", { email: "SUNG@lab.tw" });
  assert.equal(test1.json.ok, true);
  assert.deepEqual(test1.json.counts, { publications: 4, members: 2, alumni: 1, profile: 3 });
  assert.match(test1.json.text, /連線成功：宋建美，論文 4 篇、目前成員 2 位、畢業成員 1 位/);
  assert.equal((await call("POST", "/api/admin/platform/test", { email: "nobody@lab.tw" })).json.found, false);
  assert.equal((await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "bad" })).status, 400);
  const saved = await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "sung@lab.tw" });
  assert.equal(saved.json.available, true);
  assert.equal(saved.json.sites.find((s) => s.id === site.id).email, "sung@lab.tw");
  assert.equal((await getSettings(env, ["platform:" + site.id]))["platform:" + site.id], "sung@lab.tw");
  // The teacher sees it linked; the start screen data says nothing waits yet.
  const view = await call("GET", `/api/sites/${site.id}/platform`, null, "sung@lab.tw");
  assert.equal(view.json.linked, true);
  assert.deepEqual((await call("GET", "/api/me", null, "sung@lab.tw")).json.sites[0].platform, { pending: 0 });
});

test("從研究平台同步 in the editor: a preview first, then one saved version the teacher publishes; again = nothing", async () => {
  const { env, site, call } = await world();
  await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "sung@lab.tw" });
  const before = await getSite(env, site.id);
  const preview = await call("POST", `/api/sites/${site.id}/platform/preview`, {}, "sung@lab.tw");
  assert.equal(preview.status, 200);
  assert.equal(preview.json.counts.added, 4);
  assert.equal(preview.json.counts.updated, 3);
  assert.ok(preview.json.files.some(([p]) => p === "members.html"));
  assert.ok(preview.json.texts["members.html"].after.includes("林新生"));
  assert.equal((await getSite(env, site.id)).draft_commit, before.draft_commit, "a preview saves nothing");

  const done = await call("POST", `/api/sites/${site.id}/platform/sync`, {}, "sung@lab.tw");
  assert.equal(done.status, 200);
  assert.equal(done.json.published, 0, "from the editor: saved, not published");
  const after = await getSite(env, site.id);
  assert.notEqual(after.draft_commit, before.draft_commit);
  assert.equal(after.published_commit, before.published_commit);
  assert.match((await getCommit(env, after.draft_commit)).message, /^研究平台同步：新增 4、更新 3$/);
  assert.equal((await getCommit(env, after.draft_commit)).author, "研究平台同步");
  assert.equal(done.json.platform.pending, 7);
  assert.equal(done.json.platform.log[0].source, "manual");
  assert.equal((await call("GET", "/api/me", null, "sung@lab.tw")).json.sites[0].platform.pending, 7);
  // The teacher's profile is in the lab profile for the AI.
  const lab = JSON.parse((await getSettings(env, ["lab:" + site.id]))["lab:" + site.id]);
  assert.equal(lab.teacher.name, "宋建美");
  assert.match(lab.teacher.education, /臺北醫學大學護理學系 博士（2012–2017）/);

  const again = await call("POST", `/api/sites/${site.id}/platform/sync`, {}, "sung@lab.tw");
  assert.deepEqual(again.json.counts, { added: 0, updated: 0, removed: 0 });
  assert.equal((await getSite(env, site.id)).draft_commit, after.draft_commit, "idempotent: no new version");
  // Publishing clears the waiting count.
  await call("POST", `/api/sites/${site.id}/publish`, { expected: expectedVersion(await getSite(env, site.id)) }, "sung@lab.tw");
  assert.equal((await call("GET", "/api/me", null, "sung@lab.tw")).json.sites[0].platform.pending, 0);
});

test("hourly: published at once when nothing else waited; otherwise a draft and 「n 項更新待發布」", async () => {
  const { env, site, platform, call } = await world();
  await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "sung@lab.tw" });
  const r1 = await syncAllPlatform(env, T0 + HOUR);
  assert.equal(r1[0].published, 1);
  const s1 = await getSite(env, site.id);
  assert.equal(s1.published_commit, s1.draft_commit);
  assert.ok((await readAt(env, site, "members.html", "published")).includes("林新生"));
  assert.ok(!(await readAt(env, site, "pi.html", "published")).includes("2012–2017"), "the profile waits for one sync by hand");
  assert.ok((await call("GET", `/api/sites/${site.id}/platform`, null, "sung@lab.tw")).json.log[0].suggestions.some((s) => /第一次要在編輯器/.test(s)));

  // Nothing changed on the platform: no version, no log row.
  const rows = (await env.DB.prepare("SELECT COUNT(*) AS n FROM platform_syncs").first()).n;
  await syncAllPlatform(env, T0 + 2 * HOUR);
  assert.equal((await getSite(env, site.id)).draft_commit, s1.draft_commit);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM platform_syncs").first()).n, rows);

  // The teacher has unpublished work; a new paper arrives: draft only.
  await commitChanges(env, site.id, { files: [{ path: "index.html", bytes: enc.encode(head("新的首頁") + foot) }], author: "sung@lab.tw", message: "改首頁", now: T0 + 2 * HOUR });
  platform.set({ "sung@lab.tw": siteData({ publications: [{ ...P_NEW, id: "p-2027", title: "A paper the platform added this morning on nurse staffing", doi: "10.1111/jan.88888", year: 2026 }, P_CONF, P_NEW, P_ZH, P_OLD] }) });
  const r3 = await syncAllPlatform(env, T0 + 3 * HOUR);
  assert.equal(r3[0].published, 0);
  const s3 = await getSite(env, site.id);
  assert.equal(s3.published_commit, s1.published_commit);
  assert.ok((await readAt(env, site, "publications.html")).includes("jan.88888"));
  assert.equal((await call("GET", "/api/me", null, "sung@lab.tw")).json.sites[0].platform.pending, 1, "研究平台有 1 項更新待發布");
});

test("consent withdrawn: the person leaves the draft AND the public site, the rest of the draft stays unpublished", async () => {
  const { env, site, platform, call } = await world();
  await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "sung@lab.tw" });
  await syncAllPlatform(env, T0 + HOUR); // 林新生 added and published
  assert.ok((await readAt(env, site, "members.html", "published")).includes("林新生"));
  // Unpublished work elsewhere, and on the members page itself.
  await commitChanges(env, site.id, { files: [{ path: "index.html", bytes: enc.encode(head("草稿中的首頁") + foot) }], author: "sung@lab.tw", message: "改首頁", now: T0 + HOUR + 1 });
  const membersDraft = (await readAt(env, site, "members.html")).replace("基隆長庚醫院內科病房護理師", "基隆長庚醫院內科病房護理師（草稿）");
  await commitChanges(env, site.id, { files: [{ path: "members.html", bytes: enc.encode(membersDraft) }], author: "sung@lab.tw", message: "改成員", now: T0 + HOUR + 2 });
  const livePrev = (await getSite(env, site.id)).published_commit;

  platform.set({ "sung@lab.tw": siteData({ members: [M_YU, M_ALUM] }) });
  const [r] = await syncAllPlatform(env, T0 + 2 * HOUR);
  assert.equal(r.removed, 1, "one person, from both language pages");
  assert.equal(r.published, 2, "only the removal went live");
  const s = await getSite(env, site.id);
  // Public: without the person, and nothing of the unpublished work.
  const live = await readAt(env, site, "members.html", "published");
  assert.ok(!live.includes("林新生") && !(await readAt(env, site, "en/members.html", "published")).includes("Hsin-Sheng Lin"));
  assert.ok(!live.includes("（草稿）"));
  assert.ok(!(await readAt(env, site, "index.html", "published")).includes("草稿中的首頁"));
  const side = await getCommit(env, s.published_commit);
  assert.equal(side.parent_id, livePrev, "a version beside the draft, on top of what was live");
  assert.deepEqual(side.changed.map(([p]) => p).sort(), ["en/members.html", "members.html"]);
  // Draft: without the person, with the work.
  const draft = await readAt(env, site, "members.html");
  assert.ok(!draft.includes("林新生") && draft.includes("（草稿）"));
  assert.ok((await readAt(env, site, "index.html")).includes("草稿中的首頁"));
  assert.notEqual(s.draft_commit, s.published_commit);
  // 發布 lists the draft's own versions, not the whole history.
  const pending = await call("GET", `/api/sites/${site.id}/pending`, null, "sung@lab.tw");
  assert.deepEqual(pending.json.commits.map((c) => c.message), ["研究平台同步：移除 1", "改成員", "改首頁"]);
  // Publishing the draft afterwards keeps the person off the site.
  await call("POST", `/api/sites/${site.id}/publish`, { expected: expectedVersion(await getSite(env, site.id)) }, "sung@lab.tw");
  assert.ok(!(await readAt(env, site, "members.html", "published")).includes("林新生"));
  // A person entered by hand is never removed, only pointed out.
  platform.set({ "sung@lab.tw": siteData({ members: [M_ALUM] }) });
  const [r2] = await syncAllPlatform(env, T0 + 3 * HOUR);
  assert.equal(r2.removed, 0);
  assert.ok((await readAt(env, site, "members.html")).includes("游明勳"));
  const log = (await call("GET", `/api/sites/${site.id}/platform`, null, "sung@lab.tw")).json.log;
  assert.ok(log.some((x) => x.suggestions.some((s) => /游明勳.*手動加的/.test(s))));
});

test("without the LAB_PLATFORM binding everything is hidden and nothing runs", async () => {
  const { env, site, call } = await world({ binding: false });
  assert.equal(platformAvailable(env), false);
  await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "sung@lab.tw" });
  assert.equal((await call("GET", "/api/admin/platform")).json.available, false);
  assert.deepEqual(await call("GET", `/api/sites/${site.id}/platform`, null, "sung@lab.tw").then((r) => r.json), { available: false, linked: false });
  assert.equal((await call("GET", "/api/me", null, "sung@lab.tw")).json.sites[0].platform, null);
  assert.equal((await call("POST", `/api/sites/${site.id}/platform/preview`, {}, "sung@lab.tw")).status, 404);
  assert.equal((await call("POST", `/api/sites/${site.id}/platform/sync`, {}, "sung@lab.tw")).status, 404);
  assert.match((await call("POST", "/api/admin/platform/test", { email: "sung@lab.tw" })).json.error, /沒有接上研究平台/);
  assert.deepEqual(await syncAllPlatform(env, T0), []);
  // The platform answering null (not an active teacher) changes nothing either.
  const w2 = await world();
  assert.equal((await w2.call("PUT", `/api/admin/platform/sites/${w2.site.id}`, { email: "gone@lab.tw" })).status,400);
  await w2.call("PUT", `/api/admin/platform/sites/${w2.site.id}`, { email: "sung@lab.tw" });
  w2.platform.set({});
  const draft = (await getSite(w2.env, w2.site.id)).draft_commit;
  const [r] = await syncAllPlatform(w2.env, T0);
  assert.match(r.error, /找不到這位在職老師/);
  assert.equal((await getSite(w2.env, w2.site.id)).draft_commit, draft);
  await assert.rejects(() => previewSync(w2.env, w2.site), /找不到這位在職老師/);
});

/* ----------------------------------------------------------------- SSO */
async function accessFixture() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "sso1", alg: "RS256" };
  const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
  const sign = async (payload) => {
    const h = b64u(enc.encode(JSON.stringify({ alg: "RS256", kid: "sso1" })));
    const p = b64u(enc.encode(JSON.stringify(payload)));
    return h + "." + p + "." + b64u(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, enc.encode(h + "." + p))));
  };
  return { sign, certs: scriptedFetch([["/cdn-cgi/access/certs", { json: { keys: [jwk] } }]]) };
}

test("SSO: a platform sign-in becomes a LabSite session for people LabSite knows; next stays on this host", async () => {
  _resetCertCache();
  const TEAM = "sso-team.cloudflareaccess.com";
  const { sign, certs } = await accessFixture();
  const { env, site } = await world();
  const ssoEnv = { ...env, ACCESS_TEAM_DOMAIN: TEAM, SSO_ACCESS_AUD: "sso-aud", DEV_AUTH: "off" };
  const now = Date.now();
  const token = (email, aud = "sso-aud") => sign({ email, aud: [aud], iss: "https://" + TEAM, exp: Math.floor(now / 1000) + 600 });
  const app = createApp({ fetchImpl: certs });
  const get = async (pathq, headers = {}, e = ssoEnv) => app.request("https://studio.example" + pathq, { headers }, e);

  // A teacher of a site: signed in, sent where they were going.
  const ok = await get("/sso?next=/%3Fedit%3Dsung", { "Cf-Access-Jwt-Assertion": await token("Sung@Lab.tw") });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get("Location"), "/?edit=sung");
  const cookie = ok.headers.get("Set-Cookie");
  assert.match(cookie, /^ls_session=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  const me = await app.request("https://studio.example/api/me", { headers: { Cookie: cookie.split(";")[0] } }, ssoEnv);
  assert.equal((await me.json()).email, "sung@lab.tw");
  assert.equal((await env.DB.prepare("SELECT via FROM sessions WHERE email = ?").bind("sung@lab.tw").first()).via, "sso");

  // Someone LabSite does not know.
  const no = await get("/sso", { "Cf-Access-Jwt-Assertion": await token("stranger@lab.tw") });
  assert.equal(no.status, 403);
  assert.ok(!no.headers.get("Set-Cookie"));
  assert.match(await no.text(), /這個 email（stranger@lab\.tw）還沒有 LabSite 網站的權限，請管理者在 LabSite 加入你。/);
  // The administrator is known too.
  assert.equal((await get("/sso", { "Cf-Access-Jwt-Assertion": await token("admin@lab.tw") })).status, 302);

  // Tokens: another application's, none, a plain email header → refused.
  assert.equal((await get("/sso", { "Cf-Access-Jwt-Assertion": await token("sung@lab.tw", "other-aud") })).status, 401);
  assert.equal((await get("/sso")).status, 401);
  assert.equal((await get("/sso", { "Cf-Access-Authenticated-User-Email": "sung@lab.tw" })).status, 401);
  // Not configured → closed.
  assert.equal((await get("/sso", { "Cf-Access-Jwt-Assertion": await token("sung@lab.tw") }, { ...ssoEnv, SSO_ACCESS_AUD: "" })).status, 503);
  assert.equal((await get("/sso", { "Cf-Access-Jwt-Assertion": await token("sung@lab.tw") }, { ...ssoEnv, ACCESS_TEAM_DOMAIN: "" })).status, 503);
  // The whole-host ACCESS_AUD is not involved: the SSO token does not sign in to /api.
  const viaHeader = await app.request("https://studio.example/api/me", { headers: { "Cf-Access-Jwt-Assertion": await token("sung@lab.tw") } }, ssoEnv);
  assert.equal(viaHeader.status, 401);

  // next: only a path on this host.
  for (const bad of ["//evil.example/x", "https://evil.example/", "/\\evil.example", "javascript:alert(1)", "evil", "/%0d%0aSet-Cookie:x", "\u0000/"]) assert.equal(safeNext(bad), bad === "/%0d%0aSet-Cookie:x" ? "/%0d%0aSet-Cookie:x" : "/", bad);
  assert.equal(safeNext("/?edit=sung&page=en%2Fmembers.html"), "/?edit=sung&page=en%2Fmembers.html");
  assert.equal(safeNext(null), "/");
  const evil = await get("/sso?next=//evil.example", { "Cf-Access-Jwt-Assertion": await token("sung@lab.tw") });
  assert.equal(evil.headers.get("Location"), "/");
  assert.equal(typeof ssoResponse, "function");
  assert.ok(site.id);
});

/* ------------------------------------------------ the two real sites */
// With LABSITE_REAL_SITES=<folder holding sung-lab-website/ and ycho-lab-website/>
// (clones of the GitHub repositories) the planner also runs on the real pages.
const REAL = process.env.LABSITE_REAL_SITES;
test("the real sites (LABSITE_REAL_SITES): every edit keeps the pages round-tripping and a second run is empty", { skip: !REAL && "LABSITE_REAL_SITES not set" }, () => {
  for (const name of ["sung-lab-website", "ycho-lab-website"]) {
    const root = path.join(REAL, name);
    if (!fs.existsSync(root)) continue;
    const texts = {};
    const walk = (dir) => {
      for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const rel = dir ? dir + "/" + e.name : e.name;
        if (e.isDirectory()) {
          if (["en", "data", "js"].includes(rel)) walk(rel);
        } else if (/\.html$/.test(e.name) || /^data\/.*\.json$/.test(rel) || rel === "js/enrich.js") texts[rel] = fs.readFileSync(path.join(root, rel), "utf8");
      }
    };
    walk("");
    const sung = name.startsWith("sung");
    const data = cleanSiteData(
      siteData({
        teacher: teacher(sung ? {} : { name: "賀彥中", name_en: "Yen-Chung Ho", education: [] }),
        publications: [P_NEW, P_ZH, P_CONF, P_OLD],
      }),
    );
    const r = planSync({ texts, data, map: {}, mode: "manual" });
    assert.ok(r.counts.added >= 3, name + " added " + JSON.stringify(r.counts));
    for (const [p, html] of Object.entries(r.texts)) if (p.endsWith(".html")) assert.equal(roundTrip(html), roundTrip(roundTrip(html)), p);
    if (sung) assert.ok(r.texts["publications.html"].includes("jan.99999") && r.texts["members.html"].includes("林新生"));
    else assert.ok(r.texts["data/nstc.json"].includes("jan.99999") && r.texts["members.html"].includes("林新生"));
    const synced = { ...texts, ...r.texts };
    assert.deepEqual(planSync({ texts: synced, data, map: r.map, mode: "manual" }).texts, {}, name + " second run");
    // Consent withdrawn: the members pages are as if the person had never been on the platform.
    const without = { ...data, members: data.members.filter((m) => m.id !== "m-phd") };
    const gone = planSync({ texts: synced, data: without, map: r.map, mode: "removals" });
    const never = { ...texts, ...planSync({ texts, data: without, map: {}, mode: "manual" }).texts };
    for (const p of ["members.html", "en/members.html"]) assert.equal(gone.texts[p], never[p], name + " " + p + " after the removal");
  }
});

test("RPC failure is distinct from an unknown teacher and never leaks provider details", async () => {
  const { env, site, call } = await world();
  await call("PUT", `/api/admin/platform/sites/${site.id}`, { email: "sung@lab.tw" });
  env.LAB_PLATFORM.siteData = async () => { throw new Error("contact private@example.test"); };
  const result = await call("POST", `/api/sites/${site.id}/platform/sync`, {});
  assert.equal(result.status, 502);
  assert.match(result.json.error, /暫時無法/);
  assert.doesNotMatch(result.json.error, /private|找不到這位/);
  const info = await call("GET", `/api/sites/${site.id}/platform`);
  assert.equal(info.json.log[0].error, result.json.error);
  assert.equal(info.json.log[0].commit, null);
});

function completeData(over={}) {
  const data=siteData(over);
  return {...data,totals:{members:data.members.length,publications:data.publications.length}};
}

test("complete publication lists withdraw only a matching sync-owned entry on both languages and JSON",()=>{
  for(const source of [sungFiles(),ychoFiles()]) {
    const first=planSync({texts:source,data:cleanSiteData(completeData({publications:[P_NEW]}))});
    const texts={...source,...first.texts};
    const gone=planSync({texts,map:first.map,data:cleanSiteData(completeData({publications:[]})),mode:"removals"});
    assert.equal(gone.counts.removed,1,JSON.stringify(gone.suggestions));
    if ("data/nstc.json" in texts) assert.equal(gone.texts["data/nstc.json"],source["data/nstc.json"]);
    else {
      for (const path of ["publications.html","en/publications.html"]) {
        assert.doesNotMatch(gone.texts[path],/jan\.99999/);
        assert.match(gone.texts[path],/ijnurstu.2026.105553/);
      }
    }
    // A legacy source omitting a paper is not sufficient evidence to remove it.
    const old=planSync({texts,map:first.map,data:cleanSiteData(siteData({publications:[]})),mode:"removals"});
    assert.deepEqual(old.texts,{});
  }
});

test("ambiguous publications or hand-rewritten annotations are left alone with a clear warning",()=>{
  const source=ychoFiles();
  const first=planSync({texts:source,data:cleanSiteData(completeData({publications:[P_NEW]}))});
  for(const duplicate of [false,true]) {
    const rows=JSON.parse(first.texts["data/nstc.json"]);
    if (duplicate) rows.publications.push(rows.publications[1]);
    else rows.publications[1].authors="Author's personal revision";
    const texts={...source,...first.texts,"data/nstc.json":JSON.stringify(rows,null,2)+"\n"};
    const r=planSync({texts,map:first.map,data:cleanSiteData(completeData({publications:[]})),mode:"removals"});
    assert.equal(r.counts.removed,0);
    assert.match(r.suggestions.join(" "),/沒辦法自動改/);
    assert.deepEqual(r.texts,{});
    const update=planSync({texts,map:first.map,data:cleanSiteData(completeData({publications:[{...P_NEW,pages:"779-780"}]}))});
    assert.match(update.suggestions.join(" "),/沒辦法自動改/);
    assert.equal(update.texts["data/nstc.json"],undefined);
    assert.deepEqual(update.map.pubs,first.map.pubs);
  }
});

test("corrupt or incomplete platform results can never masquerade as withdrawal",async()=>{
  const {env,site,call,platform}=await world({data:completeData()});
  await call("PUT","/api/admin/platform/sites/"+site.id,{email:"sung@lab.tw"});
  await syncAllPlatform(env,T0+HOUR);
  const before=await getSite(env,site.id);
  for(const broken of [{version:"PRIVATE-VALUE"},{members:null},{publications:[]},{members:[M_PHD,M_PHD,M_PHD]},{publications:[{},P_NEW,P_CONF,P_OLD]}]) {
    platform.set({"sung@lab.tw":{...completeData(),...broken}});
    const result=await call("POST","/api/sites/"+site.id+"/platform/sync",{});
    assert.equal(result.status,502);
    assert.match(result.json.error,/不完整/);
    assert.doesNotMatch(JSON.stringify(result.json),/PRIVATE-VALUE/);
    const status=await call("GET","/api/sites/"+site.id+"/platform");
    assert.doesNotMatch(JSON.stringify(status.json),/PRIVATE-VALUE/);
    assert.deepEqual(await getSite(env,site.id),before);
  }
});

test("bad platform data shows teachers one message; the admin's error log tells the causes apart without upstream text",async()=>{
  const {env,site,call}=await world({data:completeData()});
  await call("PUT","/api/admin/platform/sites/"+site.id,{email:"sung@lab.tw"});
  const trap={get id(){ throw new TypeError("PRIVATE-VALUE"); }};
  const cases=[["PRIVATE-VALUE",/^format$/],[{...completeData(),version:"PRIVATE-VALUE"},/^version:invalid$/],[{...completeData(),version:2},/^version:2$/],
    [{...completeData(),members:null},/^rows$/],[{...completeData(),members:[trap]},/^TypeError at \S/]];
  for(const [raw,detail] of cases) {
    env.LAB_PLATFORM.siteData=async()=>raw;
    const result=await call("POST","/api/sites/"+site.id+"/platform/sync",{});
    assert.equal(result.status,502);
    assert.equal(result.json.error,"研究平台回傳的版本不符或清單不完整，保留上一次內容。");
    const [latest]=(await call("GET","/api/admin/errors")).json.errors;
    assert.match(latest.detail,detail);
    assert.doesNotMatch(JSON.stringify(latest),/PRIVATE-VALUE/);
  }
});

test("withdrawal cannot carry a private draft live or be reversed by publishing old history",async()=>{
  const {env,site,call,platform}=await world({data:completeData()});
  const path="/api/sites/"+site.id;
  await call("PUT","/api/admin/platform/sites/"+site.id,{email:"sung@lab.tw"});
  await syncAllPlatform(env,T0+HOUR);
  const before=await getSite(env,site.id);
  await commitChanges(env,site.id,{files:[{path:"index.html",bytes:enc.encode("草稿內容請勿上線")}],author:"sung@lab.tw",message:"草稿"});
  platform.set({"sung@lab.tw":completeData({publications:[P_CONF,P_OLD],members:[M_YU,M_ALUM]})});
  const [result]=await syncAllPlatform(env,T0+2*HOUR);
  assert.equal(result.removed,3,JSON.stringify(result));
  assert.equal(result.published,2);
  assert.doesNotMatch(await readAt(env,site,"index.html","published"),/草稿內容/);
  assert.doesNotMatch(await readAt(env,site,"members.html","published"),/林新生/);
  assert.doesNotMatch(await readAt(env,site,"en/publications.html","published"),/jan\.99999|數位素養/);
  assert.equal((await call("POST",path+"/publish",{commit:before.published_commit,expected:expectedVersion(await getSite(env,site.id))})).status,409);
  const restored=await call("POST",path+"/restore",{commit:before.published_commit,expected:expectedVersion(await getSite(env,site.id))});
  assert.equal(restored.status,200);
  assert.equal((await call("POST",path+"/publish",{expected:expectedVersion(await getSite(env,site.id))})).status,409);
  // Even without a change in upstream data, inspect this new draft and remove revoked entries.
  await syncAllPlatform(env,T0+3*HOUR);
  assert.doesNotMatch(await readAt(env,site,"members.html"),/林新生/);
  assert.doesNotMatch(await readAt(env,site,"publications.html"),/jan\.99999|數位素養/);
  assert.equal((await call("POST",path+"/publish",{expected:expectedVersion(await getSite(env,site.id))})).status,200);
});

test("private service receipt reports only the outcome and counters, independently of sync",async()=>{
  const {env,site,call,platform}=await world({data:completeData()});
  await call("PUT","/api/admin/platform/sites/"+site.id,{email:"sung@lab.tw"});
  const reports=[];
  platform.reportSync=async(email,row)=>{assert.equal(email,"sung@lab.tw");reports.push(row);return true};
  const [first]=await syncAllPlatform(env);
  assert.equal(first.published,1);
  assert.deepEqual(reports[0],{source:"hourly",state:"published",site_id:site.id,added:first.added,removed:first.removed,updated:first.updated,pending:0});
  await syncAllPlatform(env);
  assert.equal(reports[1].state,"checked");
  const saved=platform.siteData;
  platform.siteData=()=>{throw new Error("private@example.invalid")};
  await syncAllPlatform(env);
  assert.equal(reports.at(-1).state,"failed");
  assert.doesNotMatch(JSON.stringify(reports),/@|林新生|nurse-led/i);
  platform.siteData=saved;
  platform.reportSync=async()=>{throw new Error("unavailable")};
  const result=await runSync(env,site.id);
  assert.equal(result.error,null);
  platform.reportSync=async(_,row)=>{reports.push(row);return true};
  assert.equal((await call("PUT","/api/admin/platform/sites/"+site.id,{email:"",previous:"sung@lab.tw"})).status,200);
  assert.equal(reports.at(-1).state,"disconnected");
});

test("withdrawing consent invalidates previews, including a restored snapshot and a later live-draft link",async()=>{
  const { serve } = await import("../cloud/src/sites.js");
  const {env,site,call,platform}=await world({data:completeData()});
  const path="/api/sites/"+site.id;
  const preview=async(link, file="members.html")=>serve(new Request("https://sites.example/sung/_draft/"+link.token+"/"+file),env);
  const share=async(body={})=>call("POST",path+"/preview-links",body);
  await call("PUT","/api/admin/platform/sites/"+site.id,{email:"sung@lab.tw"});
  await syncAllPlatform(env,T0+HOUR);
  const previous=await getSite(env,site.id);
  const fixed=(await share()).json.link;
  const following=(await share({snapshot:false})).json.link;
  assert.equal(fixed.snapshot,true);
  assert.equal(following.snapshot,false);
  assert.match(await (await preview(fixed)).text(),/林新生/);
  assert.equal((await preview(following)).headers.get("Referrer-Policy"),"no-referrer");

  platform.set({"sung@lab.tw":completeData({members:[M_YU,M_ALUM]})});
  await syncAllPlatform(env,T0+2*HOUR);
  for(const link of [fixed,following]) assert.equal((await preview(link)).status,404);
  const after=(await share({snapshot:false})).json.link;
  assert.equal((await preview(after)).status,200);
  assert.doesNotMatch(await (await preview(after)).text(),/林新生/);
  const fresh=await getSite(env,site.id);
  assert.equal((await call("POST",path+"/restore",{commit:previous.published_commit,expected:expectedVersion(fresh)})).status,200);
  assert.equal((await share()).status,409);
  assert.equal((await preview(after)).status,404);
  // Simulate a sync interrupted after the withdrawal was safely persisted but before the public pointer moved.
  await env.DB.prepare("UPDATE sites SET published_commit=? WHERE id=?").bind(previous.published_commit,site.id).run();
  const page=await serve(new Request("https://sites.example/sung/members.html"),env);
  assert.equal(page.status,404);
  assert.doesNotMatch(await page.text(),/林新生/);
  assert.equal((await serve(new Request("https://sites.example/sung/index.html"),env)).status,200);
});

test("unlink is version-aware, private work stays private and old previews cannot resurface the records", async () => {
  const { env,site,call,platform } = await world({data: completeData()});
  const link = "/api/admin/platform/sites/" + site.id;
  const change = (email,previous="sung@lab.tw") => call("PUT",link,{email,previous});
  assert.equal((await change("sung@lab.tw","")).status,200);
  await syncAllPlatform(env,T0+HOUR);
  const live = await getSite(env,site.id);
  assert.match(await readAt(env,site,"members.html","published"),/林新生/);
  await commitChanges(env,site.id,{files:[{path:"index.html",bytes:enc.encode("私人提案")}],author:"sung@lab.tw",message:"討論中"});
  const frozen = await getSite(env,site.id);
  const reports = [];
  platform.reportSync=async (email,row)=>{reports.push([email,row.state]);return true};
  assert.equal((await call("PUT",link,{})).status,400);
  assert.equal((await change("","other@example.test")).status,409);
  assert.equal((await change("missing@example.test")).status,400);
  assert.deepEqual(await getSite(env,site.id),frozen);
  assert.deepEqual(reports,[]);
  assert.equal((await change("")).status,200);
  assert.deepEqual(reports,[["sung@lab.tw","disconnected"]]);
  assert.match(await readAt(env,site,"index.html"),/私人提案/);
  assert.doesNotMatch(await readAt(env,site,"index.html","published"),/私人提案/);
  for (const ref of ["draft","published"]) {
    assert.doesNotMatch(await readAt(env,site,"en/publications.html",ref),/jan\.99999/);
    assert.doesNotMatch(await readAt(env,site,"members.html",ref),/林新生/);
    assert.match(await readAt(env,site,"members.html",ref),/游明勳/);
  }
  const path="/api/sites/"+site.id;
  assert.equal((await call("POST",path+"/restore",{commit:live.published_commit,expected:expectedVersion(await getSite(env,site.id))})).status,200);
  assert.equal((await call("POST",path+"/publish",{expected:expectedVersion(await getSite(env,site.id))})).status,409);
  assert.equal((await call("GET",path+"/platform")).json.linked,false);
});

test("a lost binding prevents a new link but never prevents a local privacy removal",async()=>{
  const {env,site,call}=await world({data:completeData()});
  const path="/api/admin/platform/sites/"+site.id;
  assert.equal((await call("PUT",path,{email:"sung@lab.tw"})).status,200);
  await syncAllPlatform(env);
  assert.match(await readAt(env,site,"members.html","published"),/林新生/);
  delete env.LAB_PLATFORM;
  assert.equal((await call("PUT",path,{email:"new@example.test",previous:"sung@lab.tw"})).status,503);
  assert.equal((await call("PUT",path,{email:"",previous:"sung@lab.tw"})).status,200);
  assert.doesNotMatch(await readAt(env,site,"members.html","published"),/林新生/);
  assert.equal((await call("PUT",path,{email:"sung@lab.tw"})).status,503);
});

test("link, sync and unlink cannot race, and the lock is released after a failed upstream request", async () => {
  const {env,site,call,platform}=await world();
  const link = "/api/admin/platform/sites/" + site.id;
  await call("PUT",link,{email:"sung@lab.tw"});
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  platform.set(() => { started.resolve(); return release.promise; });
  const job = runSync(env,site.id);
  await started.promise;
  try {
    const busy = await call("PUT",link,{email:"",previous:"sung@lab.tw"});
    assert.equal(busy.status,409);
    assert.match(busy.json.error,/正在同步/);
    await assert.rejects(runSync(env,site.id),e=>e.status===409);
  } finally { release.reject(new Error("test upstream offline")); }
  await assert.rejects(job,e=>e.status===502);
  assert.equal((await call("PUT",link,{email:null,previous:"sung@lab.tw"})).status,200);
});

test("withdrawal matches both the older public entry and a newer unapproved edit in each language",async()=>{
  const old=completeData({members:[M_PHD],publications:[P_NEW]});
  const {env,site,call,platform}=await world({data:old});
  await call("PUT","/api/admin/platform/sites/"+site.id,{email:"sung@lab.tw"});
  await syncAllPlatform(env,T0+HOUR);
  const changed=completeData({
    members:[{...M_PHD,name:"林新名",name_en:"New Member"}],
    publications:[{...P_NEW,title:"An amended entry after acceptance",pages:"241-247"}],
  });
  platform.set(changed);
  await runSync(env,site.id,{source:"manual",now:T0+HOUR+10});
  assert.match(await readAt(env,site,"en/members.html"),/New Member/);
  assert.match(await readAt(env,site,"en/members.html","published"),/Hsin-Sheng Lin/);
  assert.match(await readAt(env,site,"publications.html"),/An amended entry/);
  platform.set(completeData({members:[],publications:[]}));
  const r=await runSync(env,site.id,{source:"manual",now:T0+HOUR+20});
  assert.equal(r.published,2);
  for (const ref of ["draft","published"]) for(const prefix of ["","en/"]) {
    assert.doesNotMatch(await readAt(env,site,prefix+"members.html",ref),/林新名|林新生|New Member|Hsin-Sheng Lin/);
    assert.doesNotMatch(await readAt(env,site,prefix+"publications.html",ref),/10\.1111\/jan\.99999|An amended entry|Nurse-led telehealth/);
  }
});

test("an entry added on just one language never claims the handwritten card in the other",()=>{
  const files=sungFiles();
  const member={...M_PHD,name:M_YU.name,name_en:"Example Student"};
  const first=planSync({texts:files,data:cleanSiteData(completeData({members:[member],publications:[]}))});
  const texts={...files,...first.texts};
  assert.match(texts["en/members.html"],/Example Student/);
  const retired=planSync({texts,map:first.map,data:cleanSiteData(completeData({members:[],publications:[]})),mode:"removals"});
  assert.equal(retired.texts["members.html"],undefined);
  assert.doesNotMatch(retired.texts["en/members.html"],/Example Student/);
});

test("undoing a publication cannot bring back a person or paper that is no longer public", async () => {
  const { reconciliation } = await import("../cloud/src/platform-privacy.js");
  const { env, site, call } = await world({ data: completeData() });
  const path = "/api/sites/" + site.id;
  const teacher = "sung@lab.tw";
  await call("PUT", "/api/admin/platform/sites/" + site.id, { email: teacher });
  await syncAllPlatform(env, T0 + HOUR);
  const populated = await getSite(env, site.id);
  assert.match(await readAt(env, site, "members.html"), /林新生/);
  // The teacher first returns to the original, empty site and publishes it.
  const restored = await call("POST", path + "/restore", {
    commit: site.published_commit, expected: expectedVersion(populated),
  }, teacher);
  assert.equal(restored.status, 200);
  const approved = await call("POST", path + "/publish", {
    expected: expectedVersion(await getSite(env, site.id)),
  }, teacher);
  assert.equal(approved.status, 200);
  assert.ok(approved.json.undoId);
  const expected = expectedVersion(await getSite(env, site.id));
  // Consent changes before the teacher clicks undo. Both pointers are still
  // current. The older tree itself must fail the Worker privacy check.
  await reconciliation(env, site.id, cleanSiteData(completeData({ members: [], publications: [] })), true, T0 + 2 * HOUR);
  const result = await call("POST", path + "/publish/undo", { undoId: approved.json.undoId, expected }, teacher);
  assert.equal(result.status, 409);
  assert.match(result.json.error, /已停止公開/);
  assert.deepEqual(expectedVersion(await getSite(env, site.id)), expected);
  assert.doesNotMatch(await readAt(env, site, "members.html"), /林新生/);
  assert.doesNotMatch(await readAt(env, site, "publications.html"), /jan\.99999|數位素養/);
});
