import React, { useRef, useState } from "react";
import { Button } from "@radix-ui/themes";
import { archiveReceipt } from "../site/archiveReceipt";
import { download } from "./ui";
import { DownloadSimple, SealCheck } from "@phosphor-icons/react";

export default function ArchiveCheck({ p, site, restore }) {
  const input = useRef(null);
  const [result, setResult] = useState(null);

  async function check(file) {
    if (!file) return;
    setResult({ loading: true, text: "正在核對每個檔案…" });
    try {
      const { verifyArchive } = await import("../site/verifyArchive");
      const { meta, files } = await verifyArchive(file);
      if (meta.site !== site.slug) throw new Error("這份備份屬於另一個網站，請確認下載來源。");
      const { commit } = await p.cloudCalls.version(site.id, meta.commit);
      if (!commit || commit.id !== meta.commit || commit.tree !== meta.tree) throw new Error("雲端版本的內容與這份備份不一致。請先保留原檔並聯絡管理者。");
      const status = commit.published ? "目前公開版" : commit.draft ? "目前草稿" : "歷史版本";
      setResult({ commit, receipt: archiveReceipt(site.slug, commit), text: `${files.length} 個檔案皆完整，與${status} ${commit.short} 相符。` });
    } catch (error) {
      setResult({ error: true, text: error.status === 404 ?
        "檔案校驗通過，但雲端已無這個版本。請保留 ZIP，交由管理者離線核對。" :
        error.message || "無法檢查這份備份，請重新下載。" });
    }
  }

  return (
    <>
      <div className="history-actions">
        {site.draft && site.draft !== site.published && (
          <Button size="1" variant="surface" asChild>
            <a href={p.cloudCalls.exportUrl(site.id, site.draft)} download>
              <DownloadSimple size={14} /> 下載草稿
            </a>
          </Button>
        )}
        {site.published && (
          <Button size="1" variant="surface" asChild>
            <a href={p.cloudCalls.exportUrl(site.id, site.published)} download>
              <DownloadSimple size={14} /> 下載公開版
            </a>
          </Button>
        )}
        <Button size="1" variant="outline" disabled={result?.loading || p.busy} onClick={() => input.current?.click()}>
          <SealCheck size={14} /> 檢查備份
        </Button>
        <input hidden type="file" ref={input} accept=".zip,application/zip" aria-label="選擇 LabSite 的 ZIP 備份"
          onChange={(e) => { const file = e.target.files[0]; e.target.value = ""; check(file); }} />
      </div>
      <p className="small-note">備份包含網站檔案。檢查時只向雲端核對版本，ZIP 留在這台裝置。</p>
      {result && <div role="status" className={result.error ? "small-note error-text" : "small-note"}>
        {result.text}
        {result.commit && <>
          <p>請另存核對單，與 ZIP 分開保管。核對單不含網站內容。</p>
          <Button size="1" variant="surface" onClick={() => download(
            JSON.stringify(result.receipt, null, 2) + "\n",
            `${site.slug}-${result.commit.short}-receipt.json`, "application/json",
          )}><DownloadSimple size={14} /> 另存核對單</Button>
          <details>
            <summary>內容 SHA-256</summary>
            <code style={{ overflowWrap: "anywhere" }}>{result.commit.tree}</code>
          </details>
          {!result.commit.draft && <Button size="1" variant="surface" disabled={p.busy} onClick={() => restore(result.commit)}>
            {p.anyDirty ? "先保存修改" : "用對應的雲端版本還原草稿"}
          </Button>}
        </>}
      </div>}
    </>
  );
}
