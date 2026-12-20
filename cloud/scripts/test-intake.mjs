// Exercise both deployable Worker bundles against one temporary D1, including
// the real Worker DOM, the SQL compare-and-swap and the public HTML response.
// No Cloudflare account, deployed service or existing dev database is used.
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createSite, getSite, addMember, setMemberRole, commitChanges, expectedVersion } from "../src/repo.js";
import { cloudApi } from "../../src/site/cloud.js";

const teacher = "reviewer@test.example",
  assistant = "assistant@test.example",
  admin = "admin@test.example";
const base = mkdtempSync(join(tmpdir(), "labsite-intake-"));
process.env.WRANGLER_LOG_PATH = join(base, "logs");
process.env.WRANGLER_SEND_METRICS = "false";
process.env.WRANGLER_HIDE_BANNER = "true";

function bundle(which) {
  const out = join(base, which);
  const wrangler = fileURLToPath(new URL("bin/wrangler.js", import.meta.resolve("wrangler/package.json")));
  execFileSync(process.execPath, [wrangler, "deploy", "--dry-run", "--config", "wrangler." + which + ".toml", "--outdir", out]);
  return readFileSync(join(out, which + ".js"), "utf8");
}

let mf;
try {
  const { unstable_splitSqlQuery } = await import("wrangler");
  mf = new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      workers: ["api", "sites"].map((which) => ({
        name: which,
        compatibilityDate: "2025-09-01",
        modules: true,
        script: bundle(which),
        routes: which === "sites" ? ["sites.example/*"] : ["localhost/*"],
        d1Databases: { DB: "integration-db" },
        bindings:
          which === "api"
            ? { ADMIN_EMAILS: admin, SITE_URL_TEMPLATE: "https://sites.example/{slug}/", DEV_AUTH: "on", DEV_USER_EMAIL: teacher }
            : {},
      })),
    }),
  );
  await mf.ready;
  const DB = await mf.getD1Database("DB", "api"),
    env = { DB };
  for (const path of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    const sql = readFileSync(join("migrations", path), "utf8");
    for (const query of unstable_splitSqlQuery(sql)) await DB.prepare(query).run();
  }
  const files = readdirSync("../templates/basic", { recursive: true })
    .filter((p) => /^(?:en\/)?[^/]+\.html$/.test(p))
    .map((path) => ({ path, bytes: readFileSync("../templates/basic/" + path) }));
  const site = await createSite(env, { slug: "intake", name: "演練研究室", author: teacher, files, message: "範本" });
  const { id } = site;
  await addMember(env, id, teacher, admin);
  await addMember(env, id, assistant, admin);
  await setMemberRole(env, id, assistant, "contributor", admin);
  const apiAs = (who) =>
    cloudApi(async (path, init) =>
      mf.dispatchFetch("http://localhost" + path, { ...init, headers: { ...init.headers, "X-Dev-Email": who } }),
    );
  const api = apiAs(teacher);
  const snapshot = await api.intakeStatus(id);
  assert.equal(snapshot.live.count, 12);
  assert.equal(snapshot.live.pages, 10);
  assert.equal(snapshot.live.inconsistent, false);
  console.log("public slots", snapshot.live.count, "across", snapshot.live.pages, "pages");
  const input = { published: site.published_commit, previous: null, source: "meeting", nextDate: "2098-02-01" };
  await assert.rejects(
    () => apiAs(assistant).confirmIntake(id, input),
    (e) => e.status === 403,
  );
  const { review } = await api.confirmIntake(id, input);
  assert.equal(review.by, teacher);
  assert.equal(review.matches, true);
  assert.equal((await apiAs(assistant).intakeStatus(id)).review.id, review.id);
  await assert.rejects(
    () => api.confirmIntake(id, input),
    (e) => e.status === 409,
  );
  const visitor = async () => {
    const page = await mf.dispatchFetch("https://sites.example/intake/");
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.doesNotMatch(html, /reviewer@test.example|2098-02-01|intake-review|研究室會議/);
    return html;
  };
  const html = await visitor();
  assert.ok(html.includes(snapshot.live.lines[0].text));
  const newFiles = files.map(({ path, bytes }) => ({
    path,
    bytes: Buffer.from(bytes.toString().replaceAll(snapshot.live.lines[0].text, "本學期招生請洽系辦")),
  }));
  await commitChanges(env, id, { author: assistant, files: newFiles, message: "測試招生更新" });
  const changed = expectedVersion(await getSite(env, id));
  assert.notEqual(changed.draft, changed.published);
  const { undoId } = await api.publish(id, changed.draft, changed);
  assert.equal((await api.intakeStatus(id)).review.matches, false);
  assert.ok((await visitor()).includes("本學期招生請洽系辦"));
  await api.undoPublication(id, undoId, expectedVersion(await getSite(env, id)));
  const after = await api.intakeStatus(id);
  assert.equal(after.review.matches, true);
  assert.equal(after.published, site.published_commit);
  assert.ok((await visitor()).includes(snapshot.live.lines[0].text));
  console.log("PASS local workerd + D1: role, review, stale write, public privacy, release, undo");
} finally {
  await mf?.dispose();
  rmSync(base, { recursive: true, force: true });
}
