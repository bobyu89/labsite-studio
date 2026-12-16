// GitHub 備份 (admin): the token that copies the latest draft of each
// site to a verified private repository. Same rules as the AI key: pasted once,
// tested before it is stored, then only its last four characters are shown.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";

const fmt = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Taipei" }).format(t) : "");
const STATUS = { pending:"等待核對備份版本與位置", ok: "已備份到最新", partial: "備份中", error: "失敗", skipped: "備份未啟用，請檢查權杖與目的地" };

const JOB = { release: "預約發布", sheets: "試算表移轉", patches: "網站修正", papers: "論文查詢", platform: "研究平台同步", forms: "表單清理", backup: "GitHub 備份" };

function ScheduledRun({ title, run }) {
  const status = !run ? "等候第一次執行" : run.late ? "逾時，請檢查 Cloudflare 排程"
    : !run.finishedAt ? "執行中" : run.failures.length ? "有工作失敗" : "執行完畢";
  return (
    <div className="settings-row">
      <span>{title}{run && <small className="block">{fmt(run.startedAt)}</small>}</span>
      <span className={run?.late || run?.failures.length ? "error-text" : "small-note"}>
        {status}{run?.failures.length > 0 && <small className="block">{run.failures.map((job) => JOB[job]).join("、")}</small>}
      </span>
    </div>
  );
}

export default function BackupSettings({ p, setConfirm }) {
  const [view, setView] = useState(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [repos, setRepos] = useState(null);
  useEffect(() => {
    p.cloudCalls.backupSettings().then(setView).catch((e) => setNote({ ok: false, text: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const run = async (work) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const fromEnv = view?.source === "env";
  const test = (candidate) =>
    run(async () => {
      const r = await p.cloudCalls.testBackupToken(candidate || undefined);
      setRepos(r.repos);
      if (!candidate && r.ok) setView((v)=>({...v,expiresAt:r.expiresAt}));
      setNote(r.ok ? { ok: true, text: `權杖可以寫入所有網站的儲存庫（結尾 …${r.last4}）。` } : { ok: false, text: r.error || "有些儲存庫無法寫入，見下方。" });
      return r;
    });
  const save = () =>
    run(async () => {
      const candidate = token.trim();
      const r = await p.cloudCalls.testBackupToken(candidate);
      setRepos(r.repos);
      if (!r.ok) return setNote({ ok: false, text: (r.error || "這把權杖沒辦法寫入所有網站的儲存庫，見下方。") + " 權杖沒有儲存。" });
      setView({...(await p.cloudCalls.saveBackupToken(candidate)),expiresAt:r.expiresAt});
      setToken("");
      setNote({ ok: true, text: `已儲存（結尾 …${r.last4}）。按「備份並核對」或等每小時的自動備份。` });
    });
  const backupNow = () =>
    run(async () => {
      const r = await p.cloudCalls.runBackup();
      setView(r.view);
      const failed=r.done.filter(([,status])=>status==="error").length;
      setNote({ ok: !failed, text: failed ? `有 ${failed} 個網站備份失敗，請查看下方原因。` : r.done.length ? "已執行備份核對，結果見下方。" : "沒有可核對的網站。" });
    });
  const remove = () =>
    setConfirm({
      title: "移除 GitHub 備份權杖？",
      description: "之後網站的新版本不會再備份到 GitHub；已經備份的內容不受影響。",
      confirmLabel: "移除權杖",
      action: () => run(async () => setView(await p.cloudCalls.removeBackupToken())),
    });

  if (!view) return note ? <p className="error-text">{note.text}</p> : <p className="muted">正在讀取備份設定…</p>;
  return (
    <div className="settings-card">
      <section>
        <h2>GitHub 備份權杖</h2>
        <p className="small-note">每小時備份最新草稿，包含未發布的修改。僅限未啟用 GitHub Pages 的私人儲存庫。發布網站和備份是兩個獨立步驟。</p>
        {view.configured && <p className={view.expiresAt && view.expiresAt - Date.now() < 30*86400000 ? "error-text" : "small-note"}>
          {view.expiresAt ? `權杖到期時間　${fmt(view.expiresAt)}${view.expiresAt <= Date.now() ? "（已到期）" : ""}` : "尚未取得到期日。請測試權杖，或到 GitHub 核對。"}
        </p>}
        {fromEnv ? (
          <p className="small-note">權杖由 Cloudflare 的 <code>GITHUB_BACKUP_TOKEN</code> 提供（結尾 …{view.last4}）。</p>
        ) : (
          <>
            <p className="settings-status">
              {view.configured ? (
                <>
                  目前的權杖結尾是 <strong>…{view.last4}</strong>。
                </>
              ) : (
                "還沒有權杖，所以網站只存在 LabSite（Cloudflare）一個地方。"
              )}
            </p>
            <label className="field">
              <span>{view.configured ? "新的權杖" : "權杖"}</span>
              <input type="password" value={token} autoComplete="off" spellCheck={false} placeholder="github_pat_…" onChange={(e) => setToken(e.target.value)} />
            </label>
            <p className="small-note">
              到 GitHub 的{" "}
              <a className="text-link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">
                Fine-grained tokens
              </a>{" "}
              建立：Repository access 選各網站的儲存庫，Permissions 的 Contents 設為 Read and write。儲存前會先檢查每個儲存庫都寫得進去。
            </p>
          </>
        )}
        <div className="settings-actions">
          {!fromEnv && (
            <Button color="orange" disabled={busy || token.trim().length < 20} onClick={save}>
              {busy ? "處理中" : "儲存"}
            </Button>
          )}
          <Button variant="surface" color="gray" disabled={busy || (!view.configured && token.trim().length < 20)} onClick={() => test(token.trim())}>
            測試權杖
          </Button>
          {view.configured && (
            <Button variant="surface" color="gray" disabled={busy} onClick={backupNow}>
              備份並核對
            </Button>
          )}
        </div>
        {note && (
          <p className={"settings-status " + (note.ok ? "settings-ok" : "error-text")} role="status">
            {note.text}
          </p>
        )}
        {repos && repos.length > 0 && (
          <ul className="settings-list">
            {repos.map((r) => (
              <li key={r.repo}>
                <code>{r.repo}</code> <span className={r.ok ? "settings-ok" : "error-text"}>{r.ok ? "可以寫入" : r.error}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2>排程狀態</h2>
        <p className="small-note">顯示最近一次開始的臺灣時間。各網站是否備份完成，請看下方明細。</p>
        <ScheduledRun title="每 10 分鐘檢查預約發布" run={view.maintenance?.release} />
        <ScheduledRun title="每小時同步與備份" run={view.maintenance?.hourly} />
        <Button variant="surface" color="gray" disabled={busy} onClick={() => run(async () => setView(await p.cloudCalls.backupSettings()))}>更新狀態</Button>
      </section>
      <section>
        <h2>各網站的備份</h2>
        {view.sites.map((s) => (
          <div key={s.slug} className="settings-row">
            <span>
              {s.name}
              <span className="muted"> {s.repo ? s.repo : "沒有對應的 GitHub 儲存庫"}</span>
              {s.repo && <small className="small-note" style={{ display:"block",overflowWrap:"anywhere" }}>
                分支 {s.branch}　{s.prefix || "根目錄"}{s.head && <>　最近核對的版本 <code title={s.head}>{s.head.slice(0,12)}</code></>}
              </small>}
            </span>
            <span className={s.status === "error" ? "error-text" : "muted"}>
              {s.repo ? (STATUS[s.status] || "等待下一次備份") + (s.at ? "・" + fmt(s.at) : "") + (s.status === "error" && s.error ? "：" + s.error : "") : ""}
            </span>
          </div>
        ))}
      </section>
      {view.configured && !fromEnv && (
        <section className="settings-foot">
          <span>權杖供伺服器匯入及備份儲存庫。儲存後，畫面只會顯示末四碼。</span>
          <Button variant="surface" color="red" disabled={busy} onClick={remove}>
            移除權杖
          </Button>
        </section>
      )}
    </div>
  );
}
