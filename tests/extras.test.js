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
