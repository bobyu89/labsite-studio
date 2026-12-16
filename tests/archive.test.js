import test from "node:test";
import assert from "node:assert/strict";
import { fakeEnv } from "./cloud-fakes.js";
import { createApp } from "../cloud/src/api.js";
import { commitChanges, createSite, getSite, publish, resolveRef, restoreCommit, utf8 } from "../cloud/src/repo.js";
import { sha256Hex } from "../cloud/src/bytes.js";
import { zipStream, zip } from "../cloud/src/zip.js";
import { archiveReceipt } from "../src/site/archiveReceipt.js";
import { verifyArchive } from "../src/site/verifyArchive.js";

const author = "admin@lab.tw";
const file = (path, data) => ({ path, bytes: utf8(data) });
const files = [
  file("index.html", "研究室首頁"),
  file("計畫/簡介.pdf", "example-pdf"),
  file("images/logo.png", "example-image"),
  file("assets/empty.txt", ""),
  file("en/header.png", "example-image"),
];

async function fixture(r2 = false) {
  const env = fakeEnv(r2 ? {} : { BLOBS: undefined, BLOB_CHUNK_BYTES: 5 });
  const site = await createSite(env, { slug: "example", name: "測試", author, files, message: "原始" });
  const { commit } = await commitChanges(env, site.id, { author, message: "改標題", files: [file("index.html", "研究室新首頁")] });
  const app = createApp();
  const download = (ref) => app.request("http://localhost/api/sites/" + site.id + "/export?ref=" + ref, {}, env);
  return { env, site, commit, download };
}
for (const r2 of [false, true]) {
  test("ZIP verifies the exact draft and live D1/R2 versions without adding public files (" + r2 + ")", async () => {
    const { site, commit, download } = await fixture(r2);
    for (const ref of ["draft", "published", commit.id]) {
      const response = await download(ref);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control"), /no-store/);
      const blob = await response.blob();
      const result = await verifyArchive(blob);
      assert.deepEqual(result.files.map((f) => f.path).sort(), files.map((f) => f.path).sort());
      assert.equal(result.meta.published, ref === "published");
      assert.equal(result.meta.commit, ref === "published" ? site.published_commit : commit.id);
      assert.equal(result.meta.tree, response.headers.get("X-LabSite-Tree"));
      assert.equal(result.meta.site, site.slug);
      assert.ok(!JSON.stringify(result.meta).includes(author));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      bytes[result.files[0].offset] ^= 1;
      await assert.rejects(verifyArchive(new Blob([bytes])), /備份不完整/);
      await assert.rejects(verifyArchive(blob.slice(0, -1)), /備份不完整/);
    }
  });
  test("a damaged non-home asset blocks restore, publish and download (" + r2 + ")", async () => {
    const { site, env, commit, download } = await fixture(r2);
    const { tree } = await resolveRef(env, await getSite(env, site.id));
    const hash = tree.get(r2 ? "images/logo.png" : "計畫/簡介.pdf").hash;
    if (r2) env.BLOBS.store.delete("b/" + hash);
    else await env.DB.prepare("UPDATE blob_chunks SET data = 'YWJjZGU=' WHERE hash = ? AND idx = 1").bind(hash).run();
    await assert.rejects(() => publish(env, site.id, commit.id, { actor: author }), /校驗失敗/);
    await assert.rejects(() => restoreCommit(env, site.id, site.published_commit, { author }), /校驗失敗/);
    assert.equal((await download("draft")).status, 409);
    const after = await getSite(env, site.id);
    assert.equal(after.draft_commit, commit.id);
    assert.equal(after.published_commit, site.published_commit);
  });
}

test("stored ZIP rejects malformed paths and a forged file set even with valid CRCs", async () => {
  const meta = { format: "LabSite/1", site: "example", tree: "a".repeat(64), commit: "b".repeat(64), published: false, exportedAt: new Date().toISOString() };
  for (const path of ["../file", "C:/bad", "index.html", "docs/正常文件"]) {
    const body = [...files, file(path, "內容")];
    const entries = await Promise.all(body.map(async (f) => [f.path, await sha256Hex(f.bytes), f.bytes.length]));
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    const tree = path === "docs/正常文件" ? meta.tree : await sha256Hex(JSON.stringify(entries));
    await assert.rejects(verifyArchive(new Blob([zip(body, new Date(), JSON.stringify({ ...meta, tree }))])), /備份不完整/);
  }
});

test("streamed ZIP matches the small writer byte-for-byte and stops on missing data", async () => {
  const now = new Date();
  const blob = await new Response(zipStream(files, now, "備份")).arrayBuffer();
  assert.deepEqual(new Uint8Array(blob), zip(files, now, "備份"));
  async function* bad() { yield files[0]; throw new Error("讀取中斷"); }
  await assert.rejects(() => new Response(zipStream(bad(), now, "")).arrayBuffer(), /讀取中斷/);
});

test("offline recovery requires an independent digest, recreates a private draft, and refuses to overwrite it", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, rmSync, statSync, existsSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { fileURLToPath } = await import("node:url");
  const folder = mkdtempSync(join(tmpdir(), "labsite-drill-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const src = join(folder, "site.zip");
  const out = join(folder, "isolated");
  const cmd = fileURLToPath(new URL("../tools/check-backup.js", import.meta.url));
  const recover = (...args) => spawnSync(process.execPath, [cmd, src, "--recover", out, ...args], { encoding: "utf8" });
  const { site, download } = await fixture(true);
  const response = await download("published");
  const tree = response.headers.get("X-LabSite-Tree");
  writeFileSync(src, new Uint8Array(await response.arrayBuffer()));
  assert.notEqual(recover().status, 0);
  assert.notEqual(recover("--tree", "0".repeat(64)).status, 0);
  assert.notEqual(recover("--tree", tree, "--extract", out).status, 0);
  assert.equal(existsSync(out), false);
  const receipt = archiveReceipt(site.slug, { id: site.published_commit, tree });
  const record = join(folder, "receipt.json");
  for(const patch of [{site:"different"},{commit:"e".repeat(64)},{tree:"f".repeat(64)}]) {
    writeFileSync(record, JSON.stringify({...receipt,...patch}));
    assert.notEqual(recover("--receipt",record).status,0);
    assert.equal(existsSync(out),false);
  }
  writeFileSync(record, JSON.stringify(receipt));
  const success = recover("--receipt", record);
  assert.equal(success.status, 0, success.stderr);
  const database = join(out, "labsite.sqlite");
  assert.equal(statSync(database).mode & 0o077, 0);
  const info = JSON.parse(readFileSync(join(out, "recovery.json"), "utf8"));
  assert.equal(info.tree, tree);
  assert.equal(info.files, files.length);
  assert.equal(info.published, false);
  assert.equal(info.sourceLabel.claimedVersion, site.published_commit);
  const digest = await sha256Hex(readFileSync(database));
  assert.notEqual(recover("--tree", tree).status, 0);
  assert.equal(await sha256Hex(readFileSync(database)), digest);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const result = db.prepare("SELECT s.*, c.tree_id FROM sites s JOIN commits c ON c.id=s.draft_commit").get();
    assert.equal(result.tree_id, tree);
    assert.equal(result.slug, "offline-recovery");
    assert.equal(result.published_commit, null);
    assert.equal(result.github_repo, null);
    for (const table of ["members", "settings", "preview_links"])
      assert.equal(db.prepare("SELECT count(*) AS n FROM " + table).get().n, 0);
  } finally {
    db.close();
  }
});
