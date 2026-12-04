// 字型: the public host serves web fonts itself, so a visitor's browser never
// calls Google (cloud/src/fonts.js).
import test from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { enc } from "../cloud/src/bytes.js";
import { createSite } from "../cloud/src/repo.js";
import { serve } from "../cloud/src/sites.js";
import { ownFonts, serveFont, FONT_MARK } from "../cloud/src/fonts.js";

const LINK = "https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;700&family=Inter:wght@500&display=swap";
const PAGE = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.gstatic.com" rel="preconnect" crossorigin>
  <link rel="stylesheet" href="${LINK.replace(/&/g, "&amp;")}">
  <link rel="stylesheet" href="css/theme.css">
</head>
<body><main><h1>首頁</h1></main></body>
</html>
`;
const THEME = `/* theme */\n@import url("${LINK}");\n:root { --font: "Inter", "Noto Sans TC", sans-serif; }\n`;
const GOOGLE_CSS = `/* latin */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 500;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}
`;
const google = (extra = []) =>
  scriptedFetch([
    ...extra,
    ["fonts.googleapis.com/css2", { body: GOOGLE_CSS, headers: { "Content-Type": "text/css; charset=utf-8" } }],
    ["fonts.gstatic.com/s/inter/v18/", { body: new Uint8Array([119, 79, 70, 50, 1, 2, 3]), headers: { "Content-Type": "font/woff2" } }],
  ]);

test("ownFonts: Google Fonts addresses become the site's own and the hints to Google go away", () => {
  const out = ownFonts(PAGE, "/sung/");
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(out), "nothing on the page points at Google any more");
  assert.ok(out.includes('<link rel="stylesheet" href="/sung/_fonts/css2?family=Noto+Sans+TC:wght@400;700&amp;family=Inter:wght@500&amp;display=swap">'));
  assert.ok(out.includes('<link rel="stylesheet" href="css/theme.css">'), "other links are left alone");
  assert.equal(out.split("\n").length, PAGE.split("\n").length - 2, "only the two hint lines are gone");

  assert.equal(ownFonts(THEME, "/"), THEME.replace("https://fonts.googleapis.com/css2?", "/_fonts/css2?"));
  const plain = "<p>no fonts here</p>";
  assert.equal(ownFonts(plain, "/sung/"), plain);
  // A link that merely mentions Google Fonts in its text is not an address.
  const prose = '<p>We use fonts.googleapis.com.</p><a href="https://fonts.google.com/">Google Fonts</a>';
  assert.equal(ownFonts(prose, "/sung/"), prose);
});

test("serveFont: the stylesheet and font files come through this host; nothing of the visitor is sent on", async () => {
  const fetchImpl = google();
  const visitor = { headers: { Cookie: "ls_edit=1", Referer: "https://x.workers.dev/sung/", "User-Agent": "Visitor/1.0", "X-Forwarded-For": "203.0.113.9", "CF-Connecting-IP": "203.0.113.9" } };
  const css = await serveFont(new Request("https://x.workers.dev/sung/_fonts/css2?family=Inter:wght@500&display=swap&text=abc&evil=1", visitor), "css2", null, fetchImpl);
  assert.equal(css.status, 200);
  assert.equal(css.headers.get("Content-Type"), "text/css; charset=utf-8");
  assert.equal(css.headers.get("Cache-Control"), "public, max-age=86400");
  const text = await css.text();
  assert.ok(text.includes("src: url(s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2) format('woff2')"), "font addresses are relative to the stylesheet");
  assert.ok(!text.includes("gstatic"));
  assert.equal(fetchImpl.calls[0].url, "https://fonts.googleapis.com/css2?family=Inter%3Awght%40500&display=swap", "only the known parameters are passed on");
  assert.deepEqual(Object.keys(fetchImpl.calls[0].headers).sort(), ["Accept", "User-Agent"]);
  assert.match(fetchImpl.calls[0].headers["User-Agent"], /Chrome\//, "a fixed browser name, not the visitor's");

  const file = await serveFont(new Request("https://x.workers.dev/sung/_fonts/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2", visitor), "s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2", null, fetchImpl);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("Content-Type"), "font/woff2");
  assert.equal(file.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal(new Uint8Array(await file.arrayBuffer()).length, 7);
  assert.equal(fetchImpl.calls[1].url, "https://fonts.gstatic.com/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2");
  assert.deepEqual(Object.keys(fetchImpl.calls[1].headers).sort(), ["Accept", "User-Agent"]);

  // Not an open proxy: nothing but these two shapes is fetched.
  const before = fetchImpl.calls.length;
  for (const sub of ["", "css2", "s/../../etc/passwd", "s/inter/v18/x.js", "l/font?kit=abc", "https://example.com/a.woff2", "s/inter/v18/a/b.woff2"])
    assert.equal((await serveFont(new Request("https://x.workers.dev/sung/_fonts/" + sub), sub, null, fetchImpl)).status, 404, sub);
  const many = "?" + Array.from({ length: 13 }, (_, i) => "family=F" + i).join("&");
  assert.equal((await serveFont(new Request("https://x.workers.dev/sung/_fonts/css2" + many), "css2", null, fetchImpl)).status, 404);
  assert.equal(fetchImpl.calls.length, before, "refused before any request went out");

  // Google down, or answering something unexpected: no fonts, and the page falls back to its own font list.
  const down = scriptedFetch([["fonts.googleapis.com", { status: 503, body: "busy" }]]);
  assert.equal((await serveFont(new Request("https://x.workers.dev/sung/_fonts/css2?family=Inter"), "css2", null, down)).status, 502);
  const odd = scriptedFetch([["fonts.googleapis.com", { body: "@import url(https://elsewhere.example/x.css);" }]]);
  assert.equal((await serveFont(new Request("https://x.workers.dev/sung/_fonts/css2?family=Inter"), "css2", null, odd)).status, 502, "a stylesheet that would send the browser somewhere else is not passed on");
  const broken = async () => {
    throw new Error("network");
  };
  assert.equal((await serveFont(new Request("https://x.workers.dev/sung/_fonts/css2?family=Inter"), "css2", null, broken)).status, 502);
});

test("public host: pages and stylesheets are served with their fonts pointing at the site itself", async () => {
  const env = fakeEnv();
  const file = (path, text) => ({ path, bytes: enc.encode(text) });
  await createSite(env, { slug: "sung", name: "宋老師研究室", files: [file("index.html", PAGE), file("en/index.html", PAGE), file("css/theme.css", THEME), file("js/data.js", `const F = "${LINK}";`)], author: "a", message: "init", live: true });
  const fetchImpl = google();
  const get = (path, init) => serve(new Request("https://x.workers.dev" + path, init), env, undefined, fetchImpl);

  const home = await get("/sung/");
  const html = await home.text();
  assert.ok(html.includes('href="/sung/_fonts/css2?family=Noto+Sans+TC'));
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(html));
  assert.ok(home.headers.get("ETag").endsWith(FONT_MARK + '"'));
  assert.equal((await get("/sung/", { headers: { "If-None-Match": home.headers.get("ETag") } })).status, 304);
  assert.ok((await (await get("/sung/en/")).text()).includes('href="/sung/_fonts/css2?'), "a page in a folder gets the same absolute address");

  const theme = await (await get("/sung/css/theme.css")).text();
  assert.ok(theme.includes('@import url("/sung/_fonts/css2?family=Noto+Sans+TC'));
  assert.ok((await (await get("/sung/js/data.js")).text()).includes("fonts.googleapis.com"), "scripts are not rewritten");

  const css = await get("/sung/_fonts/css2?family=Inter:wght@500&display=swap");
  assert.equal(css.status, 200);
  assert.ok((await css.text()).includes("url(s/inter/v18/"));
  const font = await get("/sung/_fonts/s/inter/v18/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2");
  assert.equal(font.headers.get("Content-Type"), "font/woff2");
  assert.equal((await get("/sung/_fonts/s/inter/v18/x.exe")).status, 404);
  assert.equal((await get("/sung/_fonts/css2?family=Inter", { method: "POST" })).status, 405);

  // A site on its own domain: the address starts at the root.
  const own = { ...env, SITE_DOMAIN: "labs.tw" };
  const page = await (await serve(new Request("https://sung.labs.tw/"), own, undefined, fetchImpl)).text();
  assert.ok(page.includes('href="/_fonts/css2?family=Noto+Sans+TC'));
  assert.equal((await serve(new Request("https://sung.labs.tw/_fonts/css2?family=Inter"), own, undefined, fetchImpl)).status, 200);
});
