// 隱私權政策、服務條款、退款說明 (cloud/src/legal.js): public pages on the
// editor host; who runs the platform comes from 平台設定.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEnv } from "./cloud-fakes.js";
import { createApp } from "../cloud/src/api.js";
import { legalPage, cleanOperator, operatorOf, LEGAL_DOCS, UPDATED } from "../cloud/src/legal.js";
import { formHtml, askHtml, privacyUrl } from "../cloud/src/visitors.js";

const jsonReq = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("legal pages: three documents, complete without an operator and safe with one", () => {
  assert.deepEqual(LEGAL_DOCS, ["privacy", "terms", "refund"]);
  for (const doc of LEGAL_DOCS) {
    const html = legalPage(doc, {});
    assert.match(html, /^<!doctype html>\n<html lang="zh-Hant">/);
    assert.ok(html.includes(`最後更新：${UPDATED}`));
    assert.ok(html.includes("營運者尚未提供聯絡 Email"), doc + ": says so plainly when nobody filled it in");
    assert.ok(!/fonts\.googleapis|<script/i.test(html), doc + ": no outside requests and no scripts");
    for (const other of LEGAL_DOCS) assert.ok(html.includes(`href="/legal/${other}"`), doc + " links " + other);
    assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  }
  assert.equal(legalPage("nothing", {}), null);
  assert.equal(legalPage("__proto__", {}), null);

  const html = legalPage("privacy", { name: '<b>王大明</b> & "研究室平台"', email: "Hello@Example.org", address: "臺北市 <script>", taxId: "12345678" });
  assert.ok(html.includes("&lt;b&gt;王大明&lt;/b&gt; &amp; &quot;研究室平台&quot;"));
  assert.ok(html.includes('<a href="mailto:hello@example.org">hello@example.org</a>'));
  assert.ok(html.includes("臺北市 &lt;script&gt;") && html.includes("12345678"));
  assert.ok(!html.includes("<script"));

  // What the policy has to say, because the code does it.
  const privacy = legalPage("privacy", {});
  for (const must of ["ls_session", "ls_edit", "最多一年", "身分（例如大學部學生", "哪一頁送出", "Cloudflare", "GitHub", "Anthropic", "OpenAI", "前 200 個字", "PBKDF2", "查詢或請求閱覽", 'id="visitors"', 'id="en" lang="en"', 'id="processors"', 'id="rights"',
    // 研究平台整合: what comes in, withdrawal, the platform's sign-in, what goes back.
    'id="platform"', "本人同意公開的成員", "已發表或已接受刊登", "取消公開", "已撤下項目", "Cloudflare Access", "只有狀態與數字", "不保存那句話的原文", "If you are listed as a lab member"])
    assert.ok(privacy.includes(must), "privacy mentions " + must);
  const refund = legalPage("refund", {});
  assert.ok(refund.includes("公測期間不收費") && refund.includes("含稅") && refund.includes("14 天內"));
  assert.ok(legalPage("terms", {}).includes("中華民國法律"));

  assert.deepEqual(cleanOperator({ name: "  A \n B ", email: "not an email", address: 5, extra: 1 }), { name: "A B", email: "", address: "5", taxId: "" });
  assert.deepEqual(cleanOperator(null), { name: "", email: "", address: "", taxId: "" });
});

test("legal pages: served without sign-in; only the administrator sets who runs the platform", async () => {
  const env = fakeEnv({ DEV_AUTH: "off" });
  const app = createApp();
  const page = await app.request("http://localhost/legal/privacy", {}, env);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("Content-Type"), /^text\/html/);
  assert.ok((await page.text()).includes("<h1>隱私權政策</h1>"));
  assert.equal((await app.request("http://localhost/legal/terms", {}, env)).status, 200);
  assert.equal((await app.request("http://localhost/legal/refund", {}, env)).status, 200);
  assert.equal((await app.request("http://localhost/legal/other", {}, env)).status, 404);
  assert.equal((await app.request("http://localhost/api/admin/operator", {}, env)).status, 401, "the setting itself needs sign-in");

  const signedIn = fakeEnv();
  const as = (email) => ({ ...signedIn, DEV_USER_EMAIL: email });
  assert.equal((await app.request("http://localhost/api/admin/operator", jsonReq("PUT", { name: "X", email: "x@example.org" }), as("teacher@lab.tw"))).status, 403);
  assert.equal((await app.request("http://localhost/api/admin/operator", jsonReq("PUT", { name: "", email: "x@example.org" }), as("admin@lab.tw"))).status, 400);
  assert.equal((await app.request("http://localhost/api/admin/operator", jsonReq("PUT", { name: "X", email: "nope" }), as("admin@lab.tw"))).status, 400);
  const saved = await app.request("http://localhost/api/admin/operator", jsonReq("PUT", { name: "知行研究室平台", email: "Privacy@Example.org", address: "臺北市" }), as("admin@lab.tw"));
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).operator, { name: "知行研究室平台", email: "privacy@example.org", address: "臺北市", taxId: "" });
  assert.deepEqual(await operatorOf(signedIn), { name: "知行研究室平台", email: "privacy@example.org", address: "臺北市", taxId: "" });
  assert.deepEqual((await (await app.request("http://localhost/api/admin/operator", {}, as("admin@lab.tw"))).json()).operator.name, "知行研究室平台");
  const shown = await (await app.request("http://localhost/legal/terms", {}, { ...signedIn, DEV_AUTH: "off" })).text();
  assert.ok(shown.includes("知行研究室平台") && shown.includes("mailto:privacy@example.org"));
});

test("public sites: the form and the question window link the privacy policy", () => {
  assert.equal(privacyUrl({ STUDIO_URL: "https://studio.example/" }), "https://studio.example/legal/privacy#visitors");
  assert.equal(privacyUrl({ STUDIO_URL: "https://studio.example" }, "en"), "https://studio.example/legal/privacy#en");
  assert.equal(privacyUrl({}), "");
  assert.equal(privacyUrl({ STUDIO_URL: "javascript:alert(1)" }), "");

  const settings = { on: true, page: "join.html", title: "加入我們", intro: "歡迎", email: "" };
  const zh = formHtml({ settings, siteName: "宋老師研究室", lang: "zh", prefix: "/sung/", page: "join.html", privacy: "https://studio.example/legal/privacy#visitors" });
  assert.ok(zh.includes('<a href="https://studio.example/legal/privacy#visitors" target="_blank" rel="noopener"') && zh.includes(">隱私權政策</a>"));
  const en = formHtml({ settings, siteName: "Sung Lab", lang: "en", prefix: "/sung/", page: "en/join.html", privacy: "https://studio.example/legal/privacy#en" });
  assert.ok(en.includes(">Privacy policy</a>"));
  assert.ok(!formHtml({ settings, siteName: "宋老師研究室", lang: "zh", prefix: "/sung/", page: "join.html" }).includes("legal/privacy"), "no link when the editor's address is not set");
  const ask = askHtml({ settings: { on: true, greeting: "有什麼想問的嗎？" }, lang: "zh", prefix: "/sung/", privacy: "https://studio.example/legal/privacy#visitors" });
  assert.ok(ask.includes(">隱私權政策</a>"));
});
