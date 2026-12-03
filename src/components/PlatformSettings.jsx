// 研究平台 (admin): which teacher on the lab's research platform each site
// belongs to (settings platform:<siteId>). 測試連線 asks the platform what it
// has for that email and shows the counts. A site without an email is never
// touched by 研究平台同步 (cloud/src/platform.js).
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";

const fmt = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(t) : "");

function SiteRow({ p, site, onSaved }) {
  const [email, setEmail] = useState(site.email);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  useEffect(() => setEmail(site.email), [site.email]);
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
  const test = () =>
    run(async () => {
      const r = await p.cloudCalls.testPlatform(email.trim());
      setNote({ ok: r.ok, text: r.text });
    });
  const save = () =>
    run(async () => {
      onSaved(await p.cloudCalls.setPlatformEmail(site.id, email.trim()));
      setNote({ ok: true, text: email.trim() ? "已儲存。老師打開編輯畫面就會看到「從研究平台同步」；每小時也會自動檢查。" : "已取消對應，這個網站不再同步。" });
    });
  const changed = email.trim().toLowerCase() !== site.email;
  return (
    <div className="platform-site">
      <div className="settings-row">
        <span>
          {site.name}
          <span className="muted">
            {" "}
            {site.email ? (site.checkedAt ? `上次同步檢查 ${fmt(site.checkedAt)}${site.ok === false ? "（失敗，見老師的同步紀錄）" : ""}` : "還沒同步過") : "沒有對應研究平台"}
          </span>
        </span>
      </div>
      <div className="platform-site-edit">
        <label className="field">
          <span>老師在研究平台用的 Email</span>
          <input type="email" value={email} autoComplete="off" spellCheck={false} placeholder="teacher@example.edu.tw" onChange={(e) => setEmail(e.target.value)} />
        </label>
        <div className="settings-actions">
          <Button variant="surface" color="gray" disabled={busy || !email.trim()} onClick={test}>
            測試連線
          </Button>
          <Button color="orange" disabled={busy || !changed} onClick={save}>
            {busy ? "處理中" : email.trim() ? "儲存" : "取消對應"}
          </Button>
        </div>
      </div>
      {note && (
        <p className={"settings-status " + (note.ok ? "settings-ok" : "error-text")} role="status">
          {note.text}
        </p>
      )}
    </div>
  );
}

export default function PlatformSettings({ p }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    p.cloudCalls.adminPlatform().then(setView).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (error) return <p className="error-text">{error}</p>;
  if (!view) return <p className="muted">正在讀取研究平台設定…</p>;
  if (!view.available)
    return (
      <div className="settings-card">
        <section>
          <p className="small-note">這個 LabSite 沒有接上研究平台（Worker 沒有 LAB_PLATFORM 服務綁定），所以這個功能不會出現。接上的步驟見 cloud/README.md「研究平台整合」。</p>
        </section>
      </div>
    );
  return (
    <div className="settings-card">
      <section>
        <h2>每個網站對應的老師</h2>
        <p className="small-note">
          填上老師在研究平台登入用的 Email，網站就會跟著研究平台更新：論文、同意公開的學生、老師的個人資料。沒有填的網站完全不會被同步改動。先按「測試連線」確認研究平台找得到這位老師。
        </p>
        {view.sites.map((s) => (
          <SiteRow key={s.id} p={p} site={s} onSaved={setView} />
        ))}
      </section>
      <section className="settings-foot">
        <span>
          用研究平台登入（/sso）：
          {view.sso ? "已設定，老師在研究平台登入後可以直接進來。" : "還沒設定（需要 ACCESS_TEAM_DOMAIN 與 SSO_ACCESS_AUD），老師仍用 Email 和密碼登入。"}
        </span>
      </section>
    </div>
  );
}
