// 遠端修改 on the server: one sentence changes the draft, with a preview
// link, 還原 and 發布; who may use it; the sign-in link for the lab platform.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { enc, dec } from "../cloud/src/bytes.js";
import { createSite, getSite, resolveRef, addMember, setMemberRole, commitChanges } from "../cloud/src/repo.js";
import { createApp } from "../cloud/src/api.js";
import { serve } from "../cloud/src/sites.js";
import { remoteSites, remoteEdit, remoteLoginLink, remotePublish, remoteUndo } from "../cloud/src/remote.js";
import { createRemote } from "../cloud/src/entry.js";
import { lineHunks } from "../src/site/merge.js";

const T0 = 1_780_000_000_000;
const TEST_KEY = "sk-ant-api03-" + "a".repeat(40) + "3f9a";
const ROOT = new URL("../templates/basic/", import.meta.url).pathname;
const NEWS = `\nconst CONFIG = {\n  SHEET_ID: "",\n};\nconst FALLBACK_NEWS = [\n  { date: "2026-10-01", category: "公告", content: "新學期開始", content_en: "New term", link: "" }\n];\n`;
// The assistant adds papers to free-text reference lists (the template's own
// lists are one field per part, which the ＋論文 form handles instead).
const pubs = (title) => `<!DOCTYPE html>
<html lang="zh-Hant">
<head><title>${title}</title></head>
<body>
  <section class="section">
    <h2>${title}</h2>
    <ol class="pub-list">
      <li class="pub-item"><p class="pub-item__text"><strong>Sung, C. M.</strong>, &amp; Chou, K. R. (2023). The effect of cognitive training on older adults in the community. <em>Journal of Advanced Nursing</em>, 79(2), 1-12.</p></li>
      <li class="pub-item"><p class="pub-item__text"><strong>Sung, C. M.</strong> (2022). Another study of nursing education and simulation. <em>Nursing Outlook</em>, 70(1), 3-9.</p></li>
    </ol>
  </section>
</body>
</html>
`;
const templateFiles = () => {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir ? dir + "/" + e.name : e.name;
      if (e.isDirectory()) {
        if (!/^(labsite|assets)$/.test(rel)) walk(rel);
      } else if (/\.(html|js|css)$/.test(e.name)) {
        const bytes = fs.readFileSync(path.join(ROOT, rel));
        if (rel === "publications.html") out.push({ path: rel, bytes: enc.encode(pubs("論文發表")) });
        else if (rel === "en/publications.html") out.push({ path: rel, bytes: enc.encode(pubs("Publications")) });
        else out.push({ path: rel, bytes: rel === "js/data.js" ? enc.encode(dec.decode(bytes) + NEWS) : new Uint8Array(bytes) });
      }
    }
  };
  walk("");
  return out;
};
const textOf = async (env, site, file, ref = "draft") => {
  const { tree } = await resolveRef(env, await getSite(env, site.id), ref);
  const e = tree.get(file);
  return e ? dec.decode(env.BLOBS.store.get("b/" + e.hash)) : null;
};
const jsonReq = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// The assistant's answer is scripted from what it was sent: `plan(context, ask)` → { reply, changes }.
function setup(plan) {
  const sent = [];
  const fetchImpl = scriptedFetch([
    [
      "api.anthropic.com/v1/messages",
      (url, init) => {
        const body = JSON.parse(init.body);
        const last = body.messages.at(-1).content;
        const context = JSON.parse(last.slice(last.indexOf("<site_context>") + 14, last.indexOf("</site_context>")));
        const ask = last.slice(last.lastIndexOf("老師說：") + 4);
        sent.push({ system: body.system, context, ask, messages: body.messages });
        return { json: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(plan(context, ask)) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } };
      },
    ],
  ]);
  return { fetchImpl, sent };
}
async function world(plan) {
  const { fetchImpl, sent } = setup(plan);
  const env = fakeEnv({ STUDIO_URL: "https://studio.example" });
  const site = await createSite(env, { slug: "sung", name: "宋老師研究室", files: templateFiles(), author: "admin@lab.tw", message: "初始匯入", now: T0 });
  await addMember(env, site.id, "teacher@lab.tw", "admin@lab.tw");
  await addMember(env, site.id, "student@lab.tw", "admin@lab.tw");
  await setMemberRole(env, site.id, "student@lab.tw", "contributor", "admin@lab.tw");
  const app = createApp({ fetchImpl });
  const as = (email) => ({ ...env, DEV_USER_EMAIL: email });
  await app.request("http://localhost/api/admin/ai", jsonReq("PUT", { key: TEST_KEY }), as("admin@lab.tw"));
  const post = (what, body = {}, email = "teacher@lab.tw") => app.request(`http://localhost/api/sites/${site.id}/remote/${what}`, jsonReq("POST", body), as(email));
  return { env, site, app, as, post, sent, fetchImpl };
}
const field = (context, text) => context.page.fields.find((f) => f.text === text)?.id;

test("remote edit: one sentence changes the draft only, with a preview link; then 還原 and 發布", async () => {
  const w = await world((context, ask) =>
    /電話/.test(ask)
      ? { reply: "已經把電話改好了。", changes: [{ type: "set_site", key: "phone", value: "02-8792-3100" }] }
      : {
          reply: "已經把首頁的名稱改好，也加了一則消息。",
          changes: [
            { type: "set_text", field: field(context, "知行研究室"), text: "知行護理研究室" },
            { type: "add_news", date: "2026-12-10", category: "公告", zh: "12/10 停課一次", en: "No class on Dec 10", link: "" },
            { type: "add_section", block: "cards", after: 0, texts: ["新區塊"], items: [] },
          ],
        },
  );
  const { env, site, post, sent } = w;
  const original = await textOf(env, site, "index.html");
  const publishedBefore = (await getSite(env, site.id)).published_commit;

  assert.equal((await post("edit", { message: "改個名字" }, "student@lab.tw")).status, 403, "students edit in the editor");
  assert.equal((await post("edit", { message: "改個名字" }, "stranger@lab.tw")).status, 403);
  assert.equal((await post("edit", { message: " " })).status, 400);

  const res = await post("edit", { message: "把研究室名稱改成知行護理研究室，另外公告 12/10 停課一次" });
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.deepEqual(r.applied.map((x) => x.type), ["set_text", "add_news"]);
  assert.deepEqual(r.skipped, [], "a new block is never proposed from a message: the server drops it");
  assert.equal(r.page, "index.html");
  assert.match(r.text, /已改到草稿（還沒公開）/);
  assert.match(r.text, /「知行研究室」→「知行護理研究室」/);
  assert.match(r.text, /回「發布」就公開；回「還原」取消這次修改。/);
  assert.match(r.previewUrl, /^https:\/\/sites\.example\/sung\/_draft\/[A-Za-z0-9_-]{20,}\/$/);

  // What the assistant was told and shown.
  assert.match(sent[0].system, /did not come from the editor/);
  assert.deepEqual(sent[0].context.blocks, []);
  assert.equal(sent[0].context.page.path, "index.html");
  assert.ok(sent[0].context.otherLanguage.fields.length > 3, "the English page comes along");
  assert.ok(sent[0].context.pages.some((p) => p.title === "研究方向"), "pages are named as the menu names them");

  // The draft moved; the public site did not.
  const fresh = await getSite(env, site.id);
  assert.equal(fresh.published_commit, publishedBefore);
  assert.equal(fresh.draft_commit, r.commit);
  const now = await textOf(env, site, "index.html");
  const hunks = lineHunks(original.split("\n"), now.split("\n"));
  assert.equal(hunks.length, 1, "one line of the page changed");
  assert.ok(now.includes("知行護理研究室</h1>"));
  assert.ok((await textOf(env, site, "js/data.js")).includes("12/10 停課一次"));
  assert.ok(!(await textOf(env, site, "index.html", "published")).includes("知行護理研究室"));

  // The preview link shows the draft.
  const preview = await serve(new Request(r.previewUrl), env);
  assert.equal(preview.status, 200);
  assert.ok((await preview.text()).includes("知行護理研究室"));

  // AI points are counted like any assistant request.
  const { results } = await env.DB.prepare("SELECT kind, detail, points, actor FROM events WHERE site_id = ? AND kind = 'ai_assist'").bind(site.id).all();
  assert.equal(results.length, 1);
  assert.match(results[0].detail, /\[訊息\]/);
  assert.doesNotMatch(results[0].detail,/把研究室名稱/);
  assert.equal(results[0].actor, "teacher@lab.tw");
  assert.ok(results[0].points >= 1);

  // A second message gets a separate snapshot and knows what was said before.
  const again = await (await post("edit", { message: "電話改成 02-8792-3100" })).json();
  assert.notEqual(again.previewUrl, r.previewUrl);
  const prior = await serve(new Request(r.previewUrl+"js/data.js"), env);
  assert.doesNotMatch(await prior.text(), /02-8792-3100/);
  assert.deepEqual(sent[1].messages.slice(0, -1).map((m) => m.role), ["user", "assistant"]);
  assert.ok((await textOf(env, site, "js/data.js")).includes('phone: "02-8792-3100"'));

  // 還原: the last message only, and only once.
  const undo = await (await post("undo")).json();
  assert.equal(undo.ok, true);
  assert.ok((await textOf(env, site, "js/data.js")).includes('phone: "02-0000-0000"'));
  assert.ok((await textOf(env, site, "index.html")).includes("知行護理研究室"), "the earlier message's change stays");
  assert.equal((await (await post("undo")).json()).ok, false);
  assert.equal((await post("undo", {}, "student@lab.tw")).status, 403);

  // 發布.
  assert.equal((await post("publish", {}, "student@lab.tw")).status, 403);
  const pub = await (await post("publish")).json();
  assert.equal(pub.ok, true);
  assert.match(pub.text, /已發布。\nhttps:\/\/sites\.example\/sung\//);
  assert.ok((await textOf(env, site, "index.html", "published")).includes("知行護理研究室"));
  const twice = await (await post("publish")).json();
  assert.deepEqual([twice.ok, /沒有還沒發布的修改/.test(twice.text)], [false, true]);
});

test("remote approval follows the requesting teacher and exact draft for 30 minutes only", async () => {
  const w = await world((context) => ({ reply: "完成", changes: [{ type: "set_text", field: field(context, "知行研究室"), text: "知行護理研究室" }] }));
  const { env, site, fetchImpl } = w;
  const actor = { email: "teacher@lab.tw" };
  const other = { email: "other@lab.tw" };
  await addMember(env, site.id, other.email, "admin@lab.tw");
  const now = Date.now();
  const change = await remoteEdit(env, site, { ...actor, message: "改名字" }, { fetchImpl, now });
  const after = await getSite(env, site.id);
  assert.match(change.previewUrl, /_draft/);
  const preview = await env.DB.prepare("SELECT * FROM preview_links WHERE site_id = ?").bind(site.id).first();
  assert.equal(preview.commit_id, after.draft_commit);
  assert.equal(preview.expires_at - now, 30 * 60 * 1000);
  assert.equal((await remoteUndo(env, after, other, { now })).ok, false);
  assert.equal((await remotePublish(env, after, other, { now })).ok, false);
  assert.equal((await remotePublish(env, after, actor, { now: preview.expires_at })).ok, false);
  assert.equal((await remoteUndo(env, after, actor, { now: preview.expires_at })).ok, false);
  await commitChanges(env, site.id, { files: [{ path: "another.txt", bytes: enc.encode("學生的內容") }], author: "student@lab.tw", message: "補充" });
  const next = await getSite(env, site.id);
  assert.equal((await remotePublish(env, next, actor, { now: now + 5000 })).ok, false);
  assert.equal((await getSite(env, site.id)).published_commit, site.published_commit);
});

test("remote edit: the page comes from the message; nothing to change means nothing is saved", async () => {
  const w = await world((context, ask) => (/論文/.test(ask) ? { reply: "已經加到論文清單最前面。", changes: [{ type: "add_publication", list: context.publicationLists[0]?.id || "L0", citation: "Sung, C. M., & Wang, X. M. (2026). A longitudinal study of cognitive training in community-dwelling older adults. Journal of Advanced Nursing, 82(3), 1234-1245.", bold: "Sung, C. M.", journal: "Journal of Advanced Nursing", url: "https://doi.org/10.1111/jan.99999" }] } : { reply: "這句話不在這一頁，請在開頭寫頁面名稱再傳一次。", changes: [] }));
  const { env, site, post, sent } = w;
  const before = (await getSite(env, site.id)).draft_commit;

  const none = await (await post("edit", { message: "把那句話改短" })).json();
  assert.deepEqual([none.commit, none.applied.length, none.previewUrl], [null, 0, ""]);
  assert.match(none.text, /這次看的是「首頁」/);
  assert.equal((await getSite(env, site.id)).draft_commit, before);

  const named = await (await post("edit", { message: "研究方向：第一段改短" })).json();
  assert.deepEqual([named.page, named.pickedBy], ["research.html", "named"]);
  assert.equal(sent[1].context.page.title, "研究方向");

  const pub = await (await post("edit", { message: "加一篇論文 https://doi.org/10.1111/jan.99999" })).json();
  assert.deepEqual([pub.page, pub.pickedBy], ["publications.html", "topic"]);
  assert.deepEqual(pub.applied.map((x) => x.type), ["add_publication"]);
  assert.ok((await textOf(env, site, "publications.html")).includes("A longitudinal study of cognitive training"));
  assert.ok((await textOf(env, site, "en/publications.html")).includes("A longitudinal study of cognitive training"), "the English list too");

  const given = await (await post("edit", { message: "把那句話改短", page: "members.html" })).json();
  assert.deepEqual([given.page, given.pickedBy], ["members.html", "given"]);
});

test("remote edit: what else waits in the draft is mentioned; 還原 never drops later edits", async () => {
  const w = await world((context) => ({ reply: "已經改好了。", changes: [{ type: "set_text", field: field(context, "知行研究室"), text: "知行護理研究室" }] }));
  const { env, site, post } = w;
  // A student changed another page in the editor; it is not published yet.
  await commitChanges(env, site.id, { files: [{ path: "contact.html", bytes: enc.encode((await textOf(env, site, "contact.html")).replace("</body>", "<!-- student --></body>")) }], author: "student@lab.tw", message: "學生改的", now: T0 + 1000 });
  const r = await (await post("edit", { message: "改名字" })).json();
  assert.equal(r.pending, 1);
  assert.match(r.text, /草稿裡另外還有 1 個檔案的修改還沒發布/);
  assert.equal(r.previewUrl,"");
  assert.equal((await (await post("publish")).json()).ok,false);

  // Someone saves in the editor after the message: 還原 stands back.
  await commitChanges(env, site.id, { files: [{ path: "research.html", bytes: enc.encode((await textOf(env, site, "research.html")).replace("</body>", "<!-- later --></body>")) }], author: "teacher@lab.tw", message: "後來在編輯器改的", now: T0 + 5000 });
  const undo = await (await post("undo")).json();
  assert.equal(undo.ok, false);
  assert.match(undo.text, /又改過了/);
  assert.ok((await textOf(env, site, "research.html")).includes("<!-- later -->"));
});

test("remote edit: a page saved by someone else in the meantime is not overwritten", async () => {
  let env0;
  let site0;
  const w = await world((context) => ({ reply: "已經改好了。", changes: [{ type: "set_text", field: field(context, "知行研究室"), text: "知行護理研究室" }] }));
  env0 = w.env;
  site0 = w.site;
  // While the assistant is writing, the editor saves the same page.
  const racing = async (...a) => {
    await commitChanges(env0, site0.id, { files: [{ path: "index.html", bytes: enc.encode((await textOf(env0, site0, "index.html")).replace("</body>", "<!-- editor --></body>")) }], author: "student@lab.tw", message: "同時改", now: T0 + 2000 });
    return w.fetchImpl(...a);
  };
  const r = await remoteEdit(env0, await getSite(env0, site0.id), { email: "teacher@lab.tw", message: "改名字" }, { fetchImpl: racing, now: T0 + 3000 });
  assert.equal(r.commit, null);
  assert.deepEqual(r.applied, []);
  assert.match(r.skipped[0].why, /同時/);
  assert.ok((await textOf(env0, site0, "index.html")).includes("<!-- editor -->"));
  assert.ok(!(await textOf(env0, site0, "index.html")).includes("知行護理研究室"));
});

test("remote: which sites a person edits by message, and the sign-in link for the lab platform", async () => {
  const w = await world(() => ({ reply: "", changes: [] }));
  const { env, site, app } = w;
  assert.deepEqual((await remoteSites(env, "teacher@lab.tw")).map((s) => [s.slug, s.unpublished]), [["sung", false]]);
  assert.deepEqual(await remoteSites(env, "student@lab.tw"), [], "contributors do not edit by message");
  assert.deepEqual(await remoteSites(env, "admin@lab.tw"), [], "being the administrator is not being this site's teacher");
  assert.deepEqual(await remoteSites(env, "nobody@lab.tw"), []);

  const link = await remoteLoginLink(env, { email: "teacher@lab.tw" }, { now: Date.now() });
  assert.match(link.url, /^https:\/\/studio\.example\/\?invite=[A-Za-z0-9_-]{20,}&edit=sung$/);
  assert.equal(link.signedIn, true);
  // The link signs that person in, once.
  const token = new URL(link.url).searchParams.get("invite");
  const login = () => app.request("http://localhost/api/login", jsonReq("POST", { invite: token }), { ...env, DEV_AUTH: "off" });
  const first = await login();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).email, "teacher@lab.tw");
  assert.notEqual((await login()).status, 200);

  const student = await remoteLoginLink(env, { email: "student@lab.tw" });
  assert.equal(student.sites[0].role, "contributor");
  await assert.rejects(() => remoteLoginLink(env, { email: "nobody@lab.tw" }), /沒有網站/);
  // The administrator never gets a sign-in through this channel.
  await addMember(env, site.id, "admin@lab.tw", "admin@lab.tw");
  const admin = await remoteLoginLink(env, { email: "admin@lab.tw" });
  assert.deepEqual([admin.url, admin.signedIn], ["https://studio.example/?edit=sung", false]);
  await assert.rejects(() => remoteLoginLink({ ...env, STUDIO_URL: "" }, { email: "teacher@lab.tw" }), /STUDIO_URL/);
});

test("the lab platform's entrance: sites, edit, undo, publish and sign-in for the person it names", async () => {
  const w = await world((context) => ({ reply: "已經改好了。", changes: [{ type: "set_text", field: field(context, "知行研究室"), text: "知行護理研究室" }] }));
  const { env, site, fetchImpl } = w;
  const remote = createRemote({ fetchImpl });
  const waited = [];
  const ctx = { waitUntil: (p) => waited.push(p) };
  const call = async (what, body, method = "POST") => {
    const res = await remote.fetch(new Request("https://labsite/" + what, method === "POST" ? { method, body: JSON.stringify(body) } : { method }), env, ctx);
    return { status: res.status, ...(await res.json()) };
  };

  assert.equal((await call("nothing", {})).status, 404);
  assert.equal((await call("edit", null, "GET")).status, 405);
  assert.equal((await call("edit", { message: "改名字" })).status, 400, "no email");
  assert.equal((await call("edit", { email: "not an email", message: "改名字" })).status, 400);
  assert.deepEqual((await call("sites", { email: "Teacher@Lab.tw" })).sites.map((s) => s.slug), ["sung"]);

  // Who may: the site's teacher. A student, a stranger and the administrator (not this site's teacher) have no site here.
  for (const email of ["student@lab.tw", "nobody@lab.tw", "admin@lab.tw"]) assert.equal((await call("edit", { email, message: "改名字" })).status, 404, email);
  // Naming the site does not help the administrator: this entrance is for the site's own teacher.
  for (const what of ["edit", "undo", "publish"]) assert.equal((await call(what, { email: "admin@lab.tw", message: "改名字", site: "sung" })).status, 403, what);
  // Naming a site does not get around the role.
  assert.equal((await call("edit", { email: "student@lab.tw", site: "sung", message: "改名字" })).status, 403);
  assert.equal((await call("edit", { email: "nobody@lab.tw", site: "sung", message: "改名字" })).status, 403);
  assert.equal((await call("publish", { email: "student@lab.tw", site: "sung" })).status, 403);
  assert.equal((await call("edit", { email: "teacher@lab.tw", site: "no-such-site", message: "改名字" })).status, 404);

  const draft = (await getSite(env, site.id)).draft_commit;
  const edit = await call("edit", { email: "teacher@lab.tw", message: "把研究室名稱改成知行護理研究室" });
  assert.equal(edit.status, 200);
  assert.deepEqual(edit.applied.map((x) => x.type), ["set_text"]);
  assert.match(edit.text, /預覽：https:\/\/sites\.example\/sung\/_draft\//);
  assert.notEqual((await getSite(env, site.id)).draft_commit, draft);

  const undo = await call("undo", { email: "teacher@lab.tw" });
  assert.deepEqual([undo.status, undo.ok], [200, true]);
  assert.ok(!(await textOf(env, site, "index.html")).includes("知行護理研究室"));

  await call("edit", { email: "teacher@lab.tw", message: "把研究室名稱改成知行護理研究室" });
  const pub = await call("publish", { email: "teacher@lab.tw" });
  assert.deepEqual([pub.status, pub.ok, pub.url], [200, true, "https://sites.example/sung/"]);
  assert.equal(pub.later, undefined, "the backup is not part of the answer");
  assert.equal(waited.length, 1, "it finishes after the answer");
  await Promise.all(waited);
  assert.ok((await textOf(env, site, "index.html", "published")).includes("知行護理研究室"));

  const login = await call("login", { email: "teacher@lab.tw" });
  assert.match(login.url, /^https:\/\/studio\.example\/\?invite=.+&edit=sung$/);

  // A teacher of two sites has to say which.
  const second = await createSite(env, { slug: "ycho", name: "何老師研究室", files: templateFiles(), author: "admin@lab.tw", message: "初始匯入", now: T0 });
  await addMember(env, second.id, "teacher@lab.tw", "admin@lab.tw");
  const which = await call("edit", { email: "teacher@lab.tw", message: "改名字" });
  assert.equal(which.status, 409);
  assert.deepEqual(which.choose.map((s) => s.slug).sort(), ["sung", "ycho"]);
  const named = await call("edit", { email: "teacher@lab.tw", site: "ycho", message: "把研究室名稱改成知行護理研究室" });
  assert.equal(named.status, 200);
  assert.ok((await textOf(env, second, "index.html")).includes("知行護理研究室"));
  assert.ok(!(await textOf(env, second, "index.html", "published")).includes("知行護理研究室"));
});

test("remote edit: an assistant that takes too long changes nothing", async () => {
  const w = await world((context) => ({ reply: "已經改好了。", changes: [{ type: "set_text", field: field(context, "知行研究室"), text: "知行護理研究室" }] }));
  const { env, site } = w;
  const slow = (...a) => new Promise((resolve) => setTimeout(() => resolve(w.fetchImpl(...a)), 1400));
  const before = (await getSite(env, site.id)).draft_commit;
  await assert.rejects(async () => remoteEdit(env, await getSite(env, site.id), { email: "teacher@lab.tw", message: "改名字" }, { fetchImpl: slow, deadlineMs: 1 }), (e) => e.status === 504 && /再傳一次/.test(e.message));
  assert.equal((await getSite(env, site.id)).draft_commit, before);
  await new Promise((r) => setTimeout(r, 700)); // let the late answer arrive: it must not write either
  assert.equal((await getSite(env, site.id)).draft_commit, before);
});
