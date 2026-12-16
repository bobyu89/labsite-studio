// Node 24. The ZIP's own hashes detect damage. A separately recorded tree
// id is needed to authenticate the original data, even after losing D1.
import { openAsBlob } from "node:fs";
import { checkReceipt } from "../src/site/archiveReceipt.js";
import { mkdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { parseArgs } from "node:util";
import { sha256Hex } from "../cloud/src/bytes.js";
import { verifyArchive } from "../src/site/verifyArchive.js";

async function main() {
  process.umask(0o077);
  const { values, positionals } = parseArgs({
    options: { receipt: { type: "string" }, recover: { type: "string" }, extract: { type: "string" }, tree: { type: "string" } },
    allowPositionals: true,
  });
  if (positionals.length !== 1) throw new Error("npm run backup:verify -- site.zip [--tree SHA256 | --receipt 核對單.json] [--extract 新資料夾 | --recover 新資料夾]");
  if (values.recover !== undefined && values.extract !== undefined)
    throw new Error("請分開執行 --extract 和 --recover，並指定不同的新資料夾。");
  if (values.recover !== undefined && !values.recover.trim()) throw new Error("請指定新的離線復原資料夾。");
  const zip = await openAsBlob(positionals[0]);
  const { meta, files } = await verifyArchive(zip);
  if (values.receipt !== undefined) {
    if (values.tree !== undefined) throw new Error("--receipt 和 --tree 請擇一使用。");
    const record = await openAsBlob(values.receipt);
    if (!record.size || record.size > 2048) throw new Error("核對單格式不符。");
    let receipt;
    try { receipt = JSON.parse(await record.text()); }
    catch { throw new Error("無法讀取核對單，請使用原始檔案。"); }
    values.tree = checkReceipt(receipt, meta);
  }
  if (values.tree !== undefined && values.tree !== meta.tree) throw new Error("ZIP 與另存的版本雜湊不符。");
  console.log(`${meta.site} · ${files.length} 個檔案 · 版本 ${meta.commit}`);
  console.log("內容 SHA-256", meta.tree);
  console.log(values.tree ? "校驗通過，與指定的內容雜湊相符。" : "檔案完整。尚未核對另外保存的雜湊，請先確認來源。");
  if (values.recover) {
    const { recoverOffline } = await import("./recover-backup.js");
    await recoverOffline({ source: positionals[0], destination: values.recover, expectedTree: values.tree, meta, files });
    console.log("已重建並逐一讀回所有檔案。labsite.sqlite 僅含一個離線私人草稿，未變更任何網站。");
    return;
  }
  if (!values.extract) return;
  await mkdir(values.extract, { mode: 0o700 });
  for (const f of files) {
    const bytes = new Uint8Array(await zip.slice(f.offset, f.offset + f.size).arrayBuffer());
    if (await sha256Hex(bytes) !== f.digest) throw new Error("解壓縮途中來源已變更。");
    const path = join(values.extract, f.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
  }
  console.log("已另存到新資料夾。網站與資料庫均未變更。");
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
