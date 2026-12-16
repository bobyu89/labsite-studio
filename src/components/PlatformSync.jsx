// 從研究平台同步: the lab's research platform keeps the teacher's papers,
// students (only those who agreed to be shown) and profile. This dialog shows
// what the platform would change on the site (DiffView of the unsaved result),
// saves it as one version on 「存成一個版本」, and lists the sync log — the
// hourly runs too (cloud/src/platform.js). Nothing here publishes, except
// that people who are no longer shown leave the public site at once.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";
import { ArrowsClockwise, Eye, FloppyDisk } from "@phosphor-icons/react";
import { Modal } from "./ui";
import DiffView from "./DiffView";

const when = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(t) : "");
const countText = (c) => [c.added && `新增 ${c.added} 項`, c.updated && `更新 ${c.updated} 項`, c.removed && `移除 ${c.removed} 項`].filter(Boolean).join("、");
const OP = { add: "新增", update: "更新", remove: "移除" };
const KIND = { pub: "論文", member: "成員", profile: "主持人資料" };

function Changes({ list }) {
  if (!list.length) return null;
  return (
    <ul className="platform-changes">
      {list.map((c, i) => (
        <li key={i}>
          <span className={"chg chg-" + (c.op === "add" ? "added" : c.op === "remove" ? "deleted" : "modified")}>{OP[c.op] || c.op}</span> {KIND[c.kind] || ""}「{c.title}」
          {c.where && <span className="muted">・{c.where}</span>}
        </li>
      ))}
    </ul>
  );
}

function Suggestions({ list }) {
  if (!list?.length) return null;
  return (
    <ul className="platform-suggestions small-note">
      {list.map((s, i) => (
        <li key={i}>{s}</li>
      ))}
    </ul>
  );
}

function LogRow({ row }) {
  const what = row.error ? "沒有同步：" + row.error : countText(row) || "沒有需要改的地方";
  const live = row.published === 1 ? "已自動發布" : row.published === 2 ? "已從公開網站移除撤回的成員或成果" : row.commit ? "存成版本，等你發布" : "";
  return (
    <li className={row.error ? "error-text" : ""}>
      <span className="muted">
        {when(row.at)}・{row.source === "manual" ? "在編輯器同步" : "每小時自動檢查"}
      </span>{" "}
      {what}
      {live && <span className="muted">（{live}）</span>}
      {(row.changes.length > 0 || row.suggestions.length > 0) && (
        <details>
          <summary>細節</summary>
          <Changes list={row.changes} />
          <Suggestions list={row.suggestions} />
        </details>
      )}
    </li>
  );
}

export default function PlatformSync({ p, open, onClose }) {
  const siteId = p.cloudSite?.id;
  const teacher = p.cloudSite?.role !== "contributor";
  const [view, setView] = useState(null); // platformView
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  useEffect(() => {
    if (!open || !siteId) return;
    setError(null);
    setNote(null);
    setPreview(null);
    setView(null);
    p.cloudCalls.platform(siteId).then(setView).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, siteId]);

  const run = async (work) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const look = () => run(async () => setPreview(await p.cloudCalls.platformPreview(siteId)));
  const save = () =>
    run(async () => {
      const r = await p.syncPlatformCloud();
      if (!r) return;
      setPreview(null);
      if (r.platform) setView(r.platform);
      if (r.error) return setError(r.error);
      const n = countText(r.counts);
      setNote(
        r.commit
          ? `已存成一個版本（${n}）。按「發布」後網站才會更新。` + (r.published === 2 ? "撤回的成員或成果已先從公開網站移除。" : "")
          : "網站和研究平台已經一致，這次沒有需要改的地方。",
      );
    });

  const nothing = preview && !preview.files.length;
  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title="從研究平台同步"
      description="研究平台上的論文、同意公開的學生和你的個人資料，會照這個網站原本的格式放上來。先看會改什麼，確認後存成一個版本，要按「發布」才會公開。"
      wide
    >
      <div className="platform-sync">
        {!view && !error && <p className="muted">正在讀取…</p>}
        {view && !view.linked && <p className="small-note warn-note">這個網站還沒有對應研究平台的老師。請管理者在「平台設定 › 研究平台」填上你在研究平台用的 Email。</p>}
        {view?.linked && (
          <>
            <p className="papers-status">
              <span>
                研究平台：{view.teacher || view.email}
                {view.checkedAt ? `・上次檢查 ${when(view.checkedAt)}` : "・還沒同步過"}
              </span>
              <Button size="2" variant="soft" disabled={busy} onClick={look}>
                <Eye size={16} /> {busy && !preview ? "讀取中…" : preview ? "重新看一次" : "看看會改什麼"}
              </Button>
            </p>
            {view.pending > 0 && <p className="site-health">研究平台有 {view.pending} 項更新待發布，按「發布」後訪客才看得到。</p>}
          </>
        )}

        {preview && (
          <section className="platform-preview">
            {nothing ? (
              <p className="settings-ok">網站和研究平台一致，不需要同步。</p>
            ) : (
              <>
                <h3>
                  {preview.teacher}・{countText(preview.counts)}
                </h3>
                <Changes list={preview.changes} />
              </>
            )}
            {preview.suggestions.length > 0 && (
              <>
                <h4>沒有自動放上的</h4>
                <Suggestions list={preview.suggestions} />
              </>
            )}
            {!nothing && <DiffView p={p} files={preview.files} texts={preview.texts} />}
            {!nothing && (
              <div className="papers-actions">
                <Button size="3" disabled={busy || !teacher} onClick={save}>
                  <FloppyDisk size={18} /> {busy ? "處理中…" : "存成一個版本"}
                </Button>
                {!teacher && <span className="small-note">只有老師可以同步；你可以先看，再請老師按。</span>}
                {teacher && p.anyDirty && <span className="small-note">你還沒保存的修改會先保存。</span>}
              </div>
            )}
          </section>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {note && (
          <p className="settings-ok" role="status">
            {note}
          </p>
        )}

        {view?.linked && (
          <section className="platform-log">
            <h3>
              <ArrowsClockwise size={16} /> 同步紀錄
            </h3>
            {view.log.length ? (
              <ul>
                {view.log.map((row, i) => (
                  <LogRow key={i} row={row} />
                ))}
              </ul>
            ) : (
              <p className="muted">還沒有紀錄。</p>
            )}
            <p className="small-note">
              平台每小時會自動檢查一次：網站沒有其他還沒發布的修改時，研究平台的更新會直接發布；有的話，會存成「研究平台同步」版本等你一起發布。學生取消同意或成果停止公開時，下一次成功同步會優先移除能辨識的自動匯入資料。手動加入或曾改寫的內容請另行核對。主持人資料（簡介、學經歷、專長）要先在這裡確認過一次，之後研究平台改了才會自動更新。同步只會改它自己放上的論文和成員；你自己加的不會被刪。
            </p>
          </section>
        )}
      </div>
    </Modal>
  );
}
