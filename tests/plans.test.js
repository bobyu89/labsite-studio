// 方案: what 免費版 / Pro / Max include, and that the server enforces it.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { enc } from "../cloud/src/bytes.js";
import { createSite, addMember, getSite, expectedVersion } from "../cloud/src/repo.js";
import { createApp } from "../cloud/src/api.js";
import { serve } from "../cloud/src/sites.js";
import { PLANS, planOf, cleanDomain } from "../src/site/plans.js";

const file = (path, text) => ({ path, bytes: enc.encode(text) });
const jsonReq = (method, body) => ({ method, headers: { "Content-Type": "application/json", Origin: "http://localhost" }, body: body === undefined ? undefined : JSON.stringify(body) });
const TEST_KEY = "sk-ant-api03-" + "a".repeat(40) + "3f9a";
const seed = (env, slug = "sung", name = "宋老師研究室") =>
  createSite(env, { slug, name, files: [file("index.html", "<html><body><h1>首頁</h1></body></html>"), file("css/main.css", "body{}")], author: "admin@lab.tw", message: "初始匯入" });

test("plans: the ladder, expiry back to 免費版, domains cleaned", () => {
  assert.deepEqual([PLANS.free.monthlyPoints, PLANS.pro.monthlyPoints, PLANS.max.monthlyPoints], [40, 300, 1000]);
  assert.deepEqual([PLANS.free.maxTier, PLANS.pro.maxTier, PLANS.max.maxTier], [2, 3, 4]);
  assert.deepEqual([PLANS.free.badge, PLANS.pro.badge, PLANS.free.domain, PLANS.pro.domain, PLANS.max.sites], [true, false, false, true, 3]);
  assert.equal(planOf(null).id, "beta", "no record: 公測版, as before plans");
  assert.equal(planOf({ plan: "gold" }).id, "beta");
  const now = 1_800_000_000_000;
  assert.equal(planOf({ plan: "pro", until: now + 1 }, now).id, "pro");
  const lapsed = planOf({ plan: "pro", until: now - 1 }, now);
  assert.deepEqual([lapsed.id, lapsed.expired, lapsed.was, lapsed.badge], ["free", true, "pro", true]);
  assert.equal(cleanDomain(" https://WangLab.tw/about "), "wanglab.tw");
  assert.equal(cleanDomain(""), "");
  for (const bad of ["wang lab.tw", "nodot", "x.workers.dev", "-a.tw", "a..tw"]) assert.equal(cleanDomain(bad), null, bad);
});

test("方案: the admin sets a plan; points, models, members and features follow it; 公測版 changes nothing", async () => {
  const sent = [];
  const fetchImpl = scriptedFetch([
    [
      "api.anthropic.com/v1/messages",
      (u, init) => {
        sent.push(JSON.parse(init.body));
        return { json: { id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: JSON.stringify({ reply: "好", changes: [] }) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } };
      },
    ],
  ]);
  const env = fakeEnv();
  const site = await seed(env);
  await addMember(env, site.id, "teacher@lab.tw", "admin@lab.tw");
  const app = createApp({ fetchImpl });
  const as = (email) => ({ ...env, DEV_USER_EMAIL: email });
  const call = (method, path, body, who = "teacher@lab.tw") => app.request("http://localhost/api" + path, body === undefined ? { method } : jsonReq(method, body), as(who));
  const setPlan = (body, who = "admin@lab.tw") => call("PUT", `/admin/sites/${site.id}/plan`, body, who);
  const mine = async () => (await (await call("GET", "/me")).json()).sites[0];
  const ask = (body = {}) => call("POST", `/sites/${site.id}/assistant`, { message: "改一下", context: { page: { path: "index.html", fields: [] } }, ...body });
  await call("PUT", "/admin/ai", { key: TEST_KEY, models: { allowed: ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], default: "claude-opus-5-5" } }, "admin@lab.tw");

  // 公測版: everything, no monthly cap — as before plans existed.
  let s = await mine();
  assert.deepEqual([s.plan.id, s.plan.monthly, s.plan.badge, s.plan.members], ["beta", null, false, 40]);
  assert.equal(s.aiModels.allowed.length, 4);
  assert.equal((await ask({ command: "polish" })).status, 200);
  assert.equal((await call("PUT", `/sites/${site.id}/schedule`, { at: Date.now() + 3600_000, expected: expectedVersion(await getSite(env,site.id)) })).status, 200);

  // Only the admin changes a plan.
  assert.equal((await setPlan({ plan: "free" }, "teacher@lab.tw")).status, 403);
  assert.equal((await setPlan({ plan: "gold" })).status, 400);
  assert.equal((await setPlan({ plan: "pro", until: Date.now() - 1000 })).status, 400);

  // 免費版: models up to 一般, no 進階功能, 3 members, 40 points a month.
  assert.equal((await setPlan({ plan: "free" })).status, 200);
  s = await mine();
  assert.deepEqual([s.plan.id, s.plan.name, s.plan.badge, s.plan.members, s.plan.monthly.limit], ["free", "免費版", true, 3, 40]);
  assert.deepEqual(s.aiModels, { allowed: ["claude-sonnet-5-5", "claude-haiku-5-5"], default: "claude-sonnet-5-5", custom: [] });
  let r = await (await ask({ model: "claude-fable-5-2" })).json();
  assert.equal(r.model, "claude-sonnet-5-5", "a model above the plan falls back to the plan's default");
  const refused = await ask({ command: "polish" });
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /設計規範指令」是 Pro 方案的功能，這個網站目前是免費版/);
  for (const [method, path, body] of [
    ["PUT", "/schedule", { at: Date.now() + 3600_000 }],
    ["POST", "/preview-links", {}],
    ["POST", "/comments", { page: "index.html", body: "看一下" }],
    ["POST", "/find-teacher", { name: "王小明", school: "某大學" }],
  ]) {
    const res = await call(method, `/sites/${site.id}${path}`, body);
    assert.equal(res.status, 403, path);
    assert.match((await res.json()).error, /方案的功能/);
  }
  assert.equal((await (await call("GET", `/sites/${site.id}/stats?days=30`)).json()).days, 7, "免費版 sees 7 days");
  // Members: the teacher plus two more, then full.
  for (const who of ["s1@lab.tw", "s2@lab.tw"]) assert.equal((await call("POST", `/sites/${site.id}/team`, { email: who })).status, 200);
  const full = await call("POST", `/sites/${site.id}/team`, { email: "s3@lab.tw" });
  assert.equal(full.status, 400);
  assert.match((await full.json()).error, /免費版的網站最多 3 位成員/);

  // Monthly points: 20 a day on 免費版, 40 a month.
  await env.DB.prepare("INSERT INTO events (site_id, kind, actor, created_at, points) VALUES (?, 'ai_assist', 'x', ?, 34)").bind(site.id, Date.now() - 36 * 3600_000).run();
  const inMonth = new Date(Date.now() + 8 * 3600_000).getUTCDate() > 2; // the 34 points fall in this month unless it is the 1st or 2nd
  s = await mine();
  if (inMonth) {
    assert.equal(s.plan.monthly.used, 40, "4 for the Opus request on 公測版, 2 for the Sonnet one, 34 earlier this month");
    const spent = await ask();
    assert.equal(spent.status, 429);
    assert.match((await spent.json()).error, /這個月的 AI 點數用完了（免費版每月 40 點，已用 40 點）/);
  }

  // Pro: the strong tier, 進階功能, 300 points; not the strongest model.
  assert.equal((await setPlan({ plan: "pro", until: Date.now() + 30 * 86400_000 })).status, 200);
  s = await mine();
  assert.deepEqual([s.plan.id, s.plan.badge, s.plan.monthly.limit, s.aiModels.allowed.includes("claude-opus-5-5"), s.aiModels.allowed.includes("claude-fable-5-2")], ["pro", false, 300, true, false]);
  assert.equal((await ask({ command: "polish" })).status, 200);
  assert.equal((await call("POST", `/sites/${site.id}/team`, { email: "s3@lab.tw" })).status, 200);
  // Max: every tier.
  await setPlan({ plan: "max" });
  r = await (await ask({ model: "claude-fable-5-2" })).json();
  assert.equal(r.model, "claude-fable-5-2");
  const logged = await env.DB.prepare("SELECT detail FROM events WHERE kind = 'plan' ORDER BY id DESC LIMIT 1").first();
  assert.match(logged.detail, /^Max/);
});

test("方案: 免費版 pages carry the LabSite line; a paid site is served on its own domain", async () => {
  const env = fakeEnv({ STUDIO_URL: "https://studio.example" });
  const site = await seed(env);
  const other = await seed(env, "lin", "林老師研究室");
  const app = createApp({ fetchImpl: scriptedFetch([]) });
  const setPlan = (id, body) => app.request(`http://localhost/api/admin/sites/${id}/plan`, jsonReq("PUT", body), env);
  const page = async (url) => {
    const res = await serve(new Request(url), env);
    return { status: res.status, etag: res.headers.get("ETag"), html: await res.text() };
  };

  // 公測版: the page as stored.
  const plain = await page("https://x.workers.dev/sung/");
  assert.doesNotMatch(plain.html, /Made with/);
  // 免費版: one line before </body>, linking to the editor; a different ETag; other files untouched.
  await setPlan(site.id, { plan: "free" });
  const free = await page("https://x.workers.dev/sung/");
  assert.match(free.html, /<div data-labsite-badge[^>]*>Made with <a href="https:\/\/studio\.example"[^>]*>LabSite<\/a> <span aria-hidden="true">·<\/span> <a href="https:\/\/studio\.example\/legal\/privacy#visitors"[^>]*>隱私權政策<\/a><\/div><\/body>/);
  assert.notEqual(free.etag, plain.etag);
  assert.equal((await serve(new Request("https://x.workers.dev/sung/", { headers: { "If-None-Match": free.etag } }), env)).status, 304);
  assert.doesNotMatch((await page("https://x.workers.dev/sung/css/main.css")).html, /Made with/);
  // 免費版 cannot have its own domain.
  const no = await setPlan(site.id, { domain: "sunglab.tw" });
  assert.equal(no.status, 400);
  assert.match((await no.json()).error, /免費版不能設定自己的網域/);

  // Pro: the line is gone at once, and the domain serves the site at the root (www too).
  const ok = await setPlan(site.id, { plan: "pro", domain: "https://SungLab.tw/" });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).plan.host, "sunglab.tw");
  assert.doesNotMatch((await page("https://x.workers.dev/sung/")).html, /Made with/);
  for (const host of ["sunglab.tw", "www.sunglab.tw"]) {
    const own = await page(`https://${host}/`);
    assert.deepEqual([own.status, /首頁/.test(own.html)], [200, true], host);
    assert.equal((await page(`https://${host}/css/main.css`)).status, 200);
  }
  assert.equal((await page("https://unknown.tw/")).status, 404);
  const me = await (await app.request("http://localhost/api/me", {}, env)).json();
  assert.equal(me.sites.find((x) => x.id === site.id).url, "https://sunglab.tw/", "the editor shows the site's own address");
  // One domain, one site; a bad name is refused; "" takes it away.
  assert.equal((await setPlan(other.id, { domain: "sunglab.tw" })).status, 409);
  assert.equal((await setPlan(site.id, { domain: "not a domain" })).status, 400);
  await setPlan(site.id, { domain: "" });
  assert.equal((await page("https://sunglab.tw/")).status, 404);
  assert.equal((await getSite(env, "sung")).slug, "sung");
});

test("方案: a Max teacher builds further sites with the wizard; they share the plan and its points", async () => {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = new URL("../templates/basic/", import.meta.url).pathname;
  const files = [];
  const walk = (dir, rel = "") => {
    for (const f of readdirSync(dir)) {
      const full = join(dir, f);
      const r = rel ? rel + "/" + f : f;
      if (statSync(full).isDirectory()) walk(full, r);
      else if (/\.(html|js|css|json|xml|svg)$/.test(f)) files.push({ path: r, text: readFileSync(full, "utf8") });
    }
  };
  walk(root);
  const env = fakeEnv();
  env.ASSETS = {
    async fetch(req) {
      return new URL(req.url).pathname === "/templates/basic.json"
        ? new Response(JSON.stringify({ id: "basic", name: "導引", files }), { headers: { "Content-Type": "application/json" } })
        : new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } });
    },
  };
  const plan = { name_en: "Lab", pages: [{ page: "index", keep: true, purpose: "首頁" }], pack: "calm", pack_reason: "安靜", one_line: "一句話", style_words: "安靜", content: {} };
  const app = createApp({
    fetchImpl: scriptedFetch([["api.anthropic.com/v1/messages", () => ({ json: { id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text: JSON.stringify(plan) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })]]),
  });
  const site = await seed(env);
  await addMember(env, site.id, "teacher@lab.tw", "admin@lab.tw");
  const as = (email) => ({ ...env, DEV_USER_EMAIL: email });
  const call = (method, path, body, who = "teacher@lab.tw") => app.request("http://localhost/api" + path, body === undefined ? { method } : jsonReq(method, body), as(who));
  const answers = { name: "計畫網站", about: "這是一個三年期的整合型研究計畫網站。" };
  const build = (slug) => call("POST", "/sites", { template: "basic", slug, name: "計畫 " + slug, wizard: { fill: {}, drop: [], fields: {} } });
  await call("PUT", "/admin/ai", { key: TEST_KEY }, "admin@lab.tw");

  // 公測版 and Pro: one site; no wizard for the teacher.
  assert.equal((await (await call("GET", "/me")).json()).canCreate, null);
  assert.equal((await call("POST", "/wizard/plan", answers)).status, 403);
  await call("PUT", `/admin/sites/${site.id}/plan`, { plan: "pro" }, "admin@lab.tw");
  assert.equal((await build("p1")).status, 403);

  // Max: two more sites, made with the wizard, on the first site's points.
  await call("PUT", `/admin/sites/${site.id}/plan`, { plan: "max" }, "admin@lab.tw");
  assert.deepEqual((await (await call("GET", "/me")).json()).canCreate, { root: site.id, left: 2 });
  assert.equal((await call("POST", "/wizard/plan", answers)).status, 200);
  const charged = await env.DB.prepare("SELECT site_id, kind, points FROM events WHERE kind = 'ai_plan'").all();
  assert.deepEqual(charged.results, [{ site_id: site.id, kind: "ai_plan", points: 4 }], "the wizard's points go to the first site");
  assert.equal((await call("POST", "/sites", { github: "x/y" })).status, 403, "not a GitHub import");
  assert.equal((await build("p1")).status, 201);
  assert.equal((await build("p2")).status, 201);
  const me = await (await call("GET", "/me")).json();
  assert.equal(me.canCreate, null, "three sites: full");
  assert.deepEqual(me.sites.map((x) => [x.slug, x.role, x.plan.id, x.plan.child, x.plan.sitesUsed, x.plan.monthly.used]).sort(), [
    ["p1", "editor", "max", true, 3, 4],
    ["p2", "editor", "max", true, 3, 4],
    ["sung", "editor", "max", false, 3, 4],
  ]);
  assert.equal((await build("p3")).status, 403);
  // A further site follows the first one's plan; its own plan cannot be set.
  const p1 = me.sites.find((x) => x.slug === "p1");
  assert.equal((await call("PUT", `/admin/sites/${p1.id}/plan`, { plan: "free" }, "admin@lab.tw")).status, 400);
  await call("PUT", `/admin/sites/${site.id}/plan`, { plan: "free" }, "admin@lab.tw");
  assert.equal((await (await call("GET", "/me")).json()).sites.find((x) => x.slug === "p1").plan.id, "free");
});
