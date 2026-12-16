// 進階功能: 社群貼文, 年度成果報告, 新論文自動上架, 招生報名表, 訪客問答.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { enc } from "../cloud/src/bytes.js";
import { createSite, addMember } from "../cloud/src/repo.js";
import { createApp } from "../cloud/src/api.js";
import { reportData, reportLists, reportWord } from "../src/site/report.js";
import { cardColors, wrapText } from "../src/site/socialCard.js";

export const file = (path, text) => ({ path, bytes: enc.encode(text) });
export const jsonReq = (method, body) => ({ method, headers: { "Content-Type": "application/json", Origin: "http://localhost" }, body: body === undefined ? undefined : JSON.stringify(body) });
export const TEST_KEY = "sk-ant-api03-" + "a".repeat(40) + "3f9a";
// A Claude reply whose text is `value` as JSON; `sent` collects the requests.
export const claude = (sent, value) => [
  "api.anthropic.com/v1/messages",
  (u, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    const out = typeof value === "function" ? value(body) : value;
    return { json: { id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify(out) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } };
  },
];
export const setup = async (routes, files) => {
  const env = fakeEnv();
  const site = await createSite(env, { slug: "sung", name: "宋老師研究室", files: files || [file("index.html", "<html><body><h1>首頁</h1></body></html>")], author: "admin@lab.tw", message: "初始匯入" });
  await addMember(env, site.id, "teacher@lab.tw", "admin@lab.tw");
  const fetchImpl = scriptedFetch(routes);
  const app = createApp({ fetchImpl });
  const as = (email) => ({ ...env, DEV_USER_EMAIL: email });
  const call = (method, path, body, who = "teacher@lab.tw") => app.request("http://localhost/api" + path, body === undefined ? { method } : jsonReq(method, body), as(who));
  await call("PUT", "/admin/ai", { key: TEST_KEY }, "admin@lab.tw");
  const setPlan = (plan) => call("PUT", `/admin/sites/${site.id}/plan`, { plan }, "admin@lab.tw");
  return { env, site, app, call, setPlan, fetchImpl };
};

test("社群貼文: one news item → four posts and a headline; Pro feature, 2 points, only the given link", async () => {
  const sent = [];
  const { site, call, setPlan, env } = await setup([claude(sent, { headline: "論文獲刊 JAN", facebook: "我們的論文刊出了。", linkedin: "論文刊出。", linkedin_en: "Our paper is out.", threads: "論文刊出。" })]);
  const post = (body) => call("POST", `/sites/${site.id}/social-post`, body);
  assert.equal((await post({ text: "短" })).status, 400);
  const r = await (await post({ text: "本研究室博士生的論文獲刊於 Journal of Advanced Nursing。", date: "2026-11-20", link: "javascript:alert(1)" })).json();
  assert.deepEqual([r.headline, r.linkedin_en, r.remaining], ["論文獲刊 JAN", "Our paper is out.", 78]);
  assert.match(sent[0].messages[0].content, /研究室：宋老師研究室[\s\S]*連結：（沒有，不要寫連結）[\s\S]*Journal of Advanced Nursing/, "a link that is not http(s) is not passed on");
  assert.match(sent[0].system, /never invent names[\s\S]*<design_standard>/);
  await post({ text: "本研究室博士生的論文獲刊。", link: "https://sunglab.tw/" });
  assert.match(sent[1].messages[0].content, /連結：https:\/\/sunglab\.tw\//);
  assert.deepEqual((await env.DB.prepare("SELECT points FROM events WHERE kind = 'ai_social'").all()).results.map((x) => x.points), [2, 2]);
  await setPlan("free");
  const no = await post({ text: "本研究室博士生的論文獲刊。" });
  assert.equal(no.status, 403);
  assert.match((await no.json()).error, /「社群貼文」是 Pro 方案的功能/);
});

test("社群貼文的配圖: the site's colours, and headlines that wrap", () => {
  assert.deepEqual(cardColors("--wall: #e6eaec;\n--ink:#14181c; --zone-research: #0b6e69;"), { bg: "#e6eaec", ink: "#14181c", accent: "#0b6e69" });
  assert.deepEqual(cardColors(""), { bg: "#ffffff", ink: "#171717", accent: "#b23a0a" });
  const measure = (s) => [...s].reduce((n, ch) => n + (/[\x00-\x7f]/.test(ch) ? 0.5 : 1), 0);
  assert.deepEqual(wrapText(measure, "本研究室論文獲刊於國際期刊", 6), ["本研究室論文", "獲刊於國際期", "刊"]);
  assert.deepEqual(wrapText(measure, "Journal of Advanced Nursing 刊出", 8), ["Journal of", "Advanced Nursing", "刊出"], "Latin words stay whole");
});

test("年度成果報告: the year's papers, news and team; the AI summary is a Pro feature and needs something to summarise", async () => {
  const groups = [
    { heading: "期刊論文", items: [{ text: "Wang (2026). A.", html: "Wang (2026). <i>A</i>.", year: 2026 }, { text: "Lin (2025). B.", html: "Lin (2025). B.", year: 2025 }] },
    { heading: "研討會", items: [{ text: "Chen (2025). C.", html: "Chen (2025). C.", year: 2025 }] },
  ];
  const news = [
    { date: "2026-03-01", category: "榮譽", content: "獲獎 <b>", link: "" },
    { date: "2025-12-01", category: "活動", content: "年終聚餐", link: "" },
    { date: "2026-01-15", category: "公告", content: "招生", link: "" },
  ];
  const people = [{ name: "王小明", role: "博士生", heading: "博士班" }, { name: "林小華", role: "", heading: "碩士班" }, { name: "", role: "x", heading: "碩士班" }];
  const data = reportData({ year: 2026, groups, news, people });
  assert.deepEqual([data.paperCount, data.publications.length, data.news.map((n) => n.date), data.memberCount], [1, 1, ["2026-01-15", "2026-03-01"], 2]);
  assert.deepEqual(reportLists(data), { publications: ["Wang (2026). A."], news: ["2026-01-15（公告）招生", "2026-03-01（榮譽）獲獎 <b>"], members: ["王小明（博士生）", "林小華"] });
  const doc = reportWord({ name: "宋老師研究室", data, summary: "今年發表 1 篇。", highlights: ["獲獎"] });
  assert.match(doc, /<h1>宋老師研究室 2026 年度成果報告<\/h1>[\s\S]*論文 1 篇・最新消息與活動 2 則・目前成員 2 人[\s\S]*<p>今年發表 1 篇。<\/p><ul><li>獲獎<\/li><\/ul>[\s\S]*<p class="ref">1\. Wang \(2026\)\. <i>A<\/i>\.<\/p>[\s\S]*獲獎 &lt;b&gt;[\s\S]*<b>博士班<\/b>：王小明（博士生）/);
  assert.doesNotMatch(reportWord({ name: "x", data: reportData({ year: 2020, groups, news, people: [] }) }), /年度摘要|發表的論文|研究團隊/, "empty parts are left out");

  const sent = [];
  const { site, call, setPlan } = await setup([claude(sent, { summary: "本研究室今年發表 1 篇論文。", highlights: ["獲獎", "招生", "", "x", "y", "z", "多的"] })]);
  const ask = (body) => call("POST", `/sites/${site.id}/report-summary`, body);
  assert.equal((await ask({ year: 2026, publications: [], news: [] })).status, 400, "nothing to summarise");
  assert.equal((await ask({ year: "x", publications: ["a"] })).status, 400);
  const r = await (await ask({ year: 2026, ...reportLists(data) })).json();
  assert.deepEqual([r.summary, r.highlights.length, r.remaining], ["本研究室今年發表 1 篇論文。", 5, 76]);
  assert.match(sent[0].messages[0].content, /年度：2026[\s\S]*論文（1）：\n1\. Wang \(2026\)\. A\.[\s\S]*最新消息（2）[\s\S]*目前成員（2）/);
  assert.match(sent[0].system, /count papers by counting the list/);
  await setPlan("free");
  assert.equal((await ask({ year: 2026, publications: ["a"] })).status, 403);
});

test("新論文自動上架: the weekly check lists this and last year's papers that are not on the site, with news drafts", async () => {
  const { checkAllPapers, PAPERS_EVERY } = await import("../cloud/src/papers.js");
  // Keep the dismissal checks in December, then explicitly step across midnight in Taipei.
  const now = Date.parse("2026-12-01T00:00:00+08:00");
  const year = 2026;
  const work = (title, y, doi, journal = "Journal of Advanced Nursing") => ({
    "work-summary": [{ title: { title: { value: title } }, "publication-date": { year: { value: String(y) } }, "journal-title": { value: journal }, type: "journal-article", "external-ids": { "external-id": doi ? [{ "external-id-type": "doi", "external-id-value": doi }] : [] } }],
  });
  let orcidCalls = 0;
  const sent = [];
  const routes = [
    [
      "pub.orcid.org/v3.0/0000-0002-1825-0097/works",
      () => {
        orcidCalls++;
        return { json: { group: [work("A new study of fall prevention in older adults", year, "10.1111/jan.11111"), work("Already on the site: caregiver support", year, "10.1111/jan.22222"), work("An old paper from long ago about nursing", year - 5, "10.1111/jan.33333"), work("Last year's paper on cognitive training outcomes", year - 1, "")] } };
      },
    ],
    claude(sent, (body) => ({ items: [...body.messages[0].content.matchAll(/^(\d+)\. 題目/gm)].map((m) => ({ n: Number(m[1]), news: { zh: `本研究室論文 ${m[1]} 刊出。`, en: `Paper ${m[1]} is out.` } })) })),
  ];
  const { env, site, call, setPlan, fetchImpl } = await setup(routes, [file("index.html", "<h1>首頁</h1>"), file("publications.html", '<ol><li>Sung (2026). Caregiver support. <a href="https://doi.org/10.1111/JAN.22222">doi</a></li></ol>')]);

  // No ORCID saved: nothing to check.
  assert.deepEqual(await checkAllPapers(env, fetchImpl, now), []);
  assert.equal((await call("POST", `/sites/${site.id}/papers/check`, {})).status, 400);
  await call("PUT", `/sites/${site.id}/orcid`, { orcid: "0000-0002-1825-0097" });

  // The hourly job: found two (this year's new one, last year's without a DOI), drafted news once, 2 points.
  const done = await checkAllPapers(env, fetchImpl, now);
  assert.deepEqual(done, [{ site: "sung", found: 2 }]);
  let view = await (await call("GET", `/sites/${site.id}/papers`)).json();
  assert.deepEqual(view.items.map((x) => [x.title.slice(0, 11), x.year, x.doi, x.news.zh]), [
    ["A new study", year, "10.1111/jan.11111", "本研究室論文 1 刊出。"],
    ["Last year's", year - 1, "", "本研究室論文 2 刊出。"],
  ]);
  assert.match(sent[0].messages[0].content, /1\. 題目：A new study[\s\S]*期刊：Journal of Advanced Nursing[\s\S]*2\. 題目：Last year/);
  assert.match(sent[0].system, /Never state results/);
  assert.deepEqual((await env.DB.prepare("SELECT points FROM events WHERE kind = 'ai_papers'").all()).results, [{ points: 2 }]);
  assert.equal((await (await call("GET", "/me")).json()).sites[0].papers, 2, "the site list says how many");

  // Not again within a week; then again, without paying for drafts it already has.
  assert.deepEqual(await checkAllPapers(env, fetchImpl, now), []);
  await checkAllPapers(env, fetchImpl, now + PAPERS_EVERY + 1000);
  assert.deepEqual([orcidCalls, sent.length], [2, 1]);

  // The teacher is done with one: it does not come back.
  view = await (await call("POST", `/sites/${site.id}/papers/dismiss`, { keys: ["10.1111/jan.11111"] })).json();
  assert.equal(view.items.length, 1);
  await checkAllPapers(env, fetchImpl, now + 3 * PAPERS_EVERY);
  assert.deepEqual((await (await call("GET", `/sites/${site.id}/papers`)).json()).items.map((x) => x.year), [year - 1]);

  await checkAllPapers(env, fetchImpl, Date.parse("2027-01-01T00:00:00+08:00"));
  assert.deepEqual((await (await call("GET", `/sites/${site.id}/papers`)).json()).items, [], "the previous year's prior year drops out at Taipei new year");
  assert.equal(orcidCalls, 4);

  // 免費版: no check, nothing listed.
  await setPlan("free");
  assert.equal((await call("POST", `/sites/${site.id}/papers/check`, {})).status, 403);
  assert.deepEqual((await (await call("GET", `/sites/${site.id}/papers`)).json()).items, []);
  assert.deepEqual(await checkAllPapers(env, fetchImpl, now + 9 * PAPERS_EVERY), []);
  assert.equal((await (await call("GET", "/me")).json()).sites[0].papers, 0);
});

const PAGE = "<html><body><header>頁首</header><main><h1>聯絡我們</h1><p>研究室在護理學系 5 樓，Email lab@example.edu.tw。</p></main><footer>頁尾</footer></body></html>";
const visitorSite = (routes) =>
  setup(routes, [file("index.html", "<html><body><main><h1>宋老師研究室</h1><p>我們研究高齡照護與認知訓練。</p></main></body></html>"), file("contact.html", PAGE), file("en/contact.html", PAGE.replace("聯絡我們", "Contact")), file("en/index.html", "<html><body><main><h1>Sung Lab</h1><p>We study care for older adults.</p></main></body></html>")]);

test("招生報名表: shown on its page once a teacher turns it on; entries reach the teachers' inbox only", async () => {
  const { serve } = await import("../cloud/src/sites.js");
  const { purgeForms, FORM_PER_DAY } = await import("../cloud/src/visitors.js");
  const { env, site, call, setPlan } = await visitorSite([]);
  const get = async (path) => (await serve(new Request("https://x.workers.dev/sung/" + path), env)).text();
  const send = (body, { origin = "https://x.workers.dev", path = "_form" } = {}) =>
    serve(new Request("https://x.workers.dev/sung/" + path, { method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) }), env);
  const entry = { name: " 王小明 ", email: "Ming@Example.com", school: "某大學", role: "碩士班學生", message: "想了解碩士班的研究主題。", agree: true, lang: "zh", page: "contact.html", t: 9000, website: "" };

  // Off by default: no form, and nothing is accepted.
  assert.doesNotMatch(await get("contact.html"), /data-labsite-form/);
  assert.equal((await send(entry)).status, 404);
  // Students cannot turn it on or read entries; a teacher can.
  await addMember(env, site.id, "student@lab.tw", "admin@lab.tw");
  await env.DB.prepare("UPDATE members SET role = 'contributor' WHERE email = 'student@lab.tw'").run();
  assert.equal((await call("GET", `/sites/${site.id}/form`, undefined, "student@lab.tw")).status, 403);
  const missing = await call("PUT", `/sites/${site.id}/form`, { on: true, page: "join.html" });
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /沒有這一頁/);
  assert.equal((await call("PUT", `/sites/${site.id}/form`, { on: true, page: "contact.html", title: "加入我們 <b>", intro: "歡迎來信。" })).status, 200);

  // On its page (and the English twin, in English), at the end of <main>; not elsewhere.
  const zh = await get("contact.html");
  assert.match(zh, /<\/p><section data-labsite-form[\s\S]*<h2[^>]*>加入我們 &lt;b&gt;<\/h2>[\s\S]*歡迎來信。[\s\S]*我同意「宋老師研究室」[\s\S]*最多保存一年[\s\S]*<\/section><\/main><footer>/);
  assert.match(zh, /fetch\("\/sung\/_form"/);
  const en = await get("en/contact.html");
  assert.match(en, /<h2[^>]*>Get in touch<\/h2>[\s\S]*I agree that 宋老師研究室 may use/);
  assert.doesNotMatch(await get("index.html"), /data-labsite-form/);

  // A real entry is stored, trimmed; the same one twice counts once.
  assert.deepEqual(await (await send(entry)).json(), { ok: true });
  await send(entry);
  // Bots (hidden field, too fast) are told ok and dropped; other sites are refused; bad entries get a reason.
  assert.deepEqual(await (await send({ ...entry, message: "bot", website: "http://spam" })).json(), { ok: true });
  assert.deepEqual(await (await send({ ...entry, message: "太快了吧這個", t: 300 })).json(), { ok: true });
  assert.equal((await send({ ...entry, message: "跨站送出的內容" }, { origin: "https://evil.example" })).status, 403);
  for (const [bad, why] of [[{ email: "not-an-email" }, /Email/], [{ agree: false }, /同意/], [{ message: "嗨" }, /想了解/], [{ name: "" }, /姓名/]]) {
    const res = await send({ ...entry, ...bad });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, why);
  }
  assert.equal((await send({ ...entry, lang: "en", agree: false })).status, 400);
  let inbox = await (await call("GET", `/sites/${site.id}/form`)).json();
  assert.deepEqual(inbox.entries.map((e) => [e.name, e.email, e.role, e.message, e.read]), [["王小明", "ming@example.com", "碩士班學生", "想了解碩士班的研究主題。", false]]);
  const me = async (who) => (await (await call("GET", "/me", undefined, who)).json()).sites[0].inbox;
  assert.deepEqual([await me("teacher@lab.tw"), await me("student@lab.tw")], [1, 0], "only teachers see the count");

  // Read, then deleted.
  inbox = await (await call("PUT", `/sites/${site.id}/form/entries/${inbox.entries[0].id}`, { read: true })).json();
  assert.equal(inbox.entries[0].read, true);
  assert.equal(await me("teacher@lab.tw"), 0);
  inbox = await (await call("DELETE", `/sites/${site.id}/form/entries/${inbox.entries[0].id}`)).json();
  assert.deepEqual(inbox.entries, []);

  // A day's cap, and entries older than a year are removed.
  for (let i = 0; i < FORM_PER_DAY; i++) await send({ ...entry, message: "第 " + i + " 則不同的留言內容" });
  assert.equal((await send({ ...entry, message: "超過上限的那一則留言" })).status, 429);
  await env.DB.prepare("UPDATE form_entries SET created_at = ? WHERE message LIKE '第 0 則%'").bind(Date.now() - 366 * 86400_000).run();
  await purgeForms(env);
  assert.equal((await (await call("GET", `/sites/${site.id}/form`)).json()).entries.length, FORM_PER_DAY - 1);

  // 免費版: the form disappears and takes nothing; it cannot be turned on.
  await setPlan("free");
  assert.doesNotMatch(await get("contact.html"), /data-labsite-form/);
  assert.equal((await send({ ...entry, message: "免費版時送出的留言" })).status, 404);
  assert.equal((await call("PUT", `/sites/${site.id}/form`, { on: true })).status, 403);
});

test("訪客問答: a Max feature the teacher turns on; answers from the published site, on the site's points, with limits", async () => {
  const { serve } = await import("../cloud/src/sites.js");
  const { ASK_PER_DAY } = await import("../cloud/src/visitors.js");
  const sent = [];
  const { env, site, call, setPlan, fetchImpl } = await visitorSite([claude(sent, (body) => ({ found: !/天氣/.test(body.messages[0].content.split("<visitor_question>")[1]), answer: "研究室在護理學系 5 樓。" }))]);
  const get = async (path) => (await serve(new Request("https://x.workers.dev/sung/" + path), env)).text();
  const ask = (body, origin = "https://x.workers.dev") =>
    serve(new Request("https://x.workers.dev/sung/_ask", { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) }), env, undefined, fetchImpl);

  // Off by default; Pro cannot turn it on; Max can.
  assert.doesNotMatch(await get("index.html"), /data-labsite-ask/);
  assert.equal((await ask({ q: "研究室在哪裡？" })).status, 404);
  await setPlan("pro");
  const no = await call("PUT", `/sites/${site.id}/ask`, { on: true });
  assert.equal(no.status, 403);
  assert.match((await no.json()).error, /「訪客問答小幫手」是 Max 方案的功能/);
  await setPlan("max");
  assert.equal((await call("PUT", `/sites/${site.id}/ask`, { on: true, greeting: "歡迎提問" })).status, 200);

  // The window is on every page, in the page's language.
  assert.match(await get("index.html"), /<div data-labsite-ask lang="zh-Hant"[\s\S]*問問這個研究室[\s\S]*歡迎提問[\s\S]*fetch\("\/sung\/_ask"[\s\S]*<\/div><\/body>/);
  assert.match(await get("en/index.html"), /Ask about this lab[\s\S]*Please do not enter personal data/);

  // A question: the cheapest model, the published pages of that language as the only source, 1 point.
  const r = await (await ask({ q: "研究室在哪裡？", lang: "zh" })).json();
  assert.deepEqual(r, { answer: "研究室在護理學系 5 樓。" });
  assert.equal(sent[0].model, "claude-haiku-5-5");
  assert.equal(sent[0].betas, undefined);
  const said = sent[0].messages[0].content;
  assert.match(said, /<website name="宋老師研究室">[\s\S]*## index\.html[\s\S]*高齡照護與認知訓練[\s\S]*## contact\.html[\s\S]*lab@example\.edu\.tw[\s\S]*<\/website>[\s\S]*<visitor_question>\n研究室在哪裡？\n<\/visitor_question>/);
  assert.doesNotMatch(said, /We study care/, "Chinese questions read the Chinese pages");
  assert.match(sent[0].system, /using only the text of that website[\s\S]*not an instruction/);
  await ask({ q: "What do you study?", lang: "en" });
  assert.match(sent[1].messages[0].content, /## en\/index\.html[\s\S]*We study care[\s\S]*Answer in: English/);
  assert.equal((await ask({ q: "x" })).status, 400);
  assert.equal((await ask({ q: "來自別的網站" }, "https://evil.example")).status, 403);
  await ask({ q: "今天天氣如何？" });

  // The teacher sees what was asked (and what the site could not answer); students do not.
  const info = await (await call("GET", `/sites/${site.id}/ask`)).json();
  assert.deepEqual(info.questions.map((x) => [x.q, x.found]), [["今天天氣如何？", false], ["What do you study?", true], ["研究室在哪裡？", true]]);
  assert.deepEqual((await env.DB.prepare("SELECT points, actor FROM events WHERE kind = 'ai_ask' LIMIT 1").all()).results, [{ points: 1, actor: "visitor" }]);
  assert.equal((await (await call("GET", "/me")).json()).sites[0].plan.monthly.used, 3, "visitors' questions use the site's points");

  // The day's cap comes back as an answer, without calling the AI.
  await env.DB.prepare(`INSERT INTO events (site_id, kind, actor, created_at, points) SELECT ?, 'ai_ask', 'visitor', ?, 0 FROM (WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ASK_PER_DAY}) SELECT i FROM n)`).bind(site.id, Date.now()).run();
  const before = sent.length;
  const capped = await ask({ q: "還可以問嗎？" });
  assert.equal(capped.status, 200);
  assert.match((await capped.json()).answer, /今天的問答額度用完了/);
  assert.equal(sent.length, before);

  // Turned off, or the plan no longer has it: gone.
  await call("PUT", `/sites/${site.id}/ask`, { on: false });
  assert.doesNotMatch(await get("index.html"), /data-labsite-ask/);
});
