// 設計展示廊: every design can be shown page by page, and a site made from
// one carries that design's layout and colours.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { createApp } from "../cloud/src/api.js";
import { resolveRef, getSite } from "../cloud/src/repo.js";
import { dec } from "../cloud/src/bytes.js";
import { STYLE_PACKS } from "../src/site/stylePacks.js";
import { GALLERY_PAGES, designPreview, designWizard } from "../src/site/gallery.js";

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
const bundle = { id: "basic", name: "導引", files };
// A design's layout: its skin's stylesheet (the template's own for the skin it ships with).
const skinCss = (skin) => (files.find((f) => f.path === `labsite/skins/${skin}/site.css`) || files.find((f) => f.path === "css/site.css")).text;

test("設計展示廊: each of the twenty-four designs previews every page, in its own layout and colours", () => {
  assert.equal(STYLE_PACKS.length, 24);
  const homes = new Set();
  for (const pack of STYLE_PACKS) {
    for (const [page] of GALLERY_PAGES) {
      const html = designPreview(bundle, pack, page, pack.id + ":" + page);
      assert.ok(html, `${pack.id} ${page}`);
      assert.ok(!/<link\b[^>]*href="(?!https?:)[^"]+\.css"/.test(html), `${pack.id} ${page}: the styles are inside the page`);
      assert.ok(html.includes(pack.vars["--zone-research"]), `${pack.id} ${page}: its own colours`);
      assert.ok(html.includes(`labsiteShot:${JSON.stringify(pack.id + ":" + page)}`), "reports its height to the card");
    }
    // The layout really is the pack's skin: its site.css is the one inlined.
    assert.ok(designPreview(bundle, pack).includes(skinCss(pack.skin).slice(0, 200)), pack.id + ": the skin's stylesheet");
    homes.add(designPreview(bundle, pack));
  }
  assert.equal(homes.size, 24, "no two designs look the same");
  assert.equal(designPreview(bundle, STYLE_PACKS[0], "no-such-page.html"), null);
  assert.equal(designPreview(null, STYLE_PACKS[0]), null);
  assert.ok(!designPreview(bundle, STYLE_PACKS[0]).includes("labsiteShot"), "the full-size view does not report");
});

test("設計展示廊: an admin creates a site straight from a design; a teacher cannot", async () => {
  const env = fakeEnv();
  env.ASSETS = {
    async fetch(req) {
      return new URL(req.url).pathname === "/templates/basic.json" ? new Response(JSON.stringify(bundle), { headers: { "Content-Type": "application/json" } }) : new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } });
    },
  };
  const app = createApp({ fetchImpl: scriptedFetch([]) });
  const call = (body, email) =>
    app.fetch(
      new Request("http://localhost/api/sites", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost", ...(email ? { "X-Dev-Email": email } : {}) },
        body: JSON.stringify(body),
      }),
      env,
    );
  const pack = STYLE_PACKS.find((x) => x.id === "community");
  const made = await call({ template: "basic", skin: pack.skin, slug: "chen-lab", name: "陳老師研究室", wizard: designWizard(pack) });
  assert.equal(made.status, 201, await made.clone().text());
  const { site } = await made.json();
  const { tree } = await resolveRef(env, await getSite(env, site.id), "draft");
  const read = (path) => dec.decode(env.BLOBS.store.get("b/" + tree.get(path).hash));
  assert.ok(read("css/theme.css").includes(pack.vars["--zone-research"]), "the design's colours");
  assert.equal(read("css/site.css"), skinCss(pack.skin), "the design's layout");
  assert.ok(read("index.html").includes("陳老師研究室"));
  assert.equal((await getSite(env, site.id)).published_commit, null, "not public until 發布");
  // A teacher who was not invited to build cannot create a site this way.
  assert.equal((await call({ template: "basic", skin: pack.skin, slug: "lin-lab", name: "林老師研究室", wizard: designWizard(pack) }, "teacher@lab.tw")).status, 403);
});
