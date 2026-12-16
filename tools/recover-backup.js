// Offline reconstruction of a single verified version. There is no Cloudflare client,
// site URL, sign-in session, live pointer or network access in this command.
import { createHash } from "node:crypto";
import { readSync } from "node:fs";
import { chmod, mkdir, open, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sqliteD1 } from "../cloud/dev/bindings.js";
import { createSite, getSite, resolveRef, verifiedFiles } from "../cloud/src/repo.js";

// createSite reads one file at a time. Re-hash this second read before inserting the blob,
// including when a ZIP was replaced since the user first ran verification.
function materialize(fd, file) {
  const data = new Uint8Array(file.size);
  for (let at = 0; at < data.length;) {
    const read = readSync(fd, data, at, data.length - at, file.offset + at);
    if (!read) throw new Error("ZIP 內容已變動。");
    at += read;
  }
  if (createHash("sha256").update(data).digest("hex") !== file.digest)
    throw new Error("重建時來源已變動，請保留原 ZIP。");
  return data;
}

export async function recoverOffline({ source, destination, expectedTree, meta, files }) {
  if (!expectedTree || expectedTree !== meta.tree)
    throw new Error("重建前請指定另存的核對單（--receipt）或 SHA-256（--tree）。");
  // Exclusive, protected destination. An interrupted directory never contains the final file.
  await mkdir(destination, { mode: 0o700 });
  const work = join(destination, "incomplete.sqlite");
  const fd = await open(source, "r");
  let site;
  try {
    const DB = sqliteD1(work);
    try {
      await chmod(work, 0o600);
      site = await createSite({ DB }, {
        slug: "offline-recovery",
        name: "離線復原，待核對公開同意",
        live: false,
        author: "離線復原",
        message: "從校驗過的 ZIP 重建為私人草稿",
        files: files.map((f) => ({ path: f.path, get bytes() { return materialize(fd.fd, f); } })),
      });
    } finally {
      DB.raw.close();
    }
  } finally {
    await fd.close();
  }
  const DB = sqliteD1(work);
  try {
    const check = DB.raw.prepare("PRAGMA integrity_check").get();
    const badRefs = DB.raw.prepare("PRAGMA foreign_key_check").all();
    const recovered = await getSite({ DB }, site.id);
    if (check.integrity_check !== "ok" || badRefs.length || !recovered?.draft_commit ||
        recovered.published_commit || recovered.github_repo || recovered.backup_commit)
      throw new Error("離線資料庫檢查失敗。");
    const { commit, tree } = await resolveRef({ DB }, recovered);
    if (commit.tree_id !== expectedTree || tree.size !== files.length)
      throw new Error("離線資料庫的檔案清單與原始備份不符。");
    let count = 0;
    for await (const _ of verifiedFiles({ DB }, tree)) count++;
    if (count !== files.length) throw new Error("離線資料庫的檔案數量不符。");
    await writeFile(join(destination, "recovery.json"), JSON.stringify({
      format: "LabSite/offline/1", tree: expectedTree, files: count, draft: commit.id, published: false,
      // The trusted tree authenticates the file contents, not the ZIP's comment or original site ownership.
      sourceLabel: { claimedSite: meta.site, claimedVersion: meta.commit },
    }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  } finally {
    DB.raw.close();
  }
  await rename(work, join(destination, "labsite.sqlite"));
}
