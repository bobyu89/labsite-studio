// 研究平台 (admin): which teacher on the lab's research platform each site
// belongs to (settings platform:<siteId>). 測試連線 asks the platform what it
// has for that email and shows the counts. A site without an email is never
// touched by 研究平台同步 (cloud/src/platform.js).
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";

const fmt = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(t) : "");

function SiteRow({ p, site, onSaved, available }) {
  const [email, setEmail] = useState(site.email);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [verified, setVerified] = useState(false);
  const [note, setNote] = useState(null);
  useEffect(() => { setEmail(site.email); setConfirmed(false); setVerified(false); }, [site.email]);

  const address = email.trim().toLowerCase();
  const changed = address !== site.email;
  const replacing = changed && !!site.email;
  const edit = (value) => {
    setEmail(value);
    setConfirmed(false);
    setVerified(false);
    setNote(null);
  };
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
  const test = () => run(async () => {
    setVerified(false);
    const r = await p.cloudCalls.testPlatform(address);
    setVerified(r.ok);
    setNote({ ok: r.ok, text: r.text });
  });
  const save = () => run(async () => {
    onSaved(await p.cloudCalls.setPlatformEmail(site.id, address, site.email));
    setNote({ ok: true, text: address
      ? "已儲存。老師可在編輯器核對同步內容，系統每小時也會自動檢查。"
      : "已解除對應，這個網站不再同步。請另行核對手動加入的資料和老師簡介。" });
  });
  return (
    <div className="platform-site" role="group" aria-label={site.name}>
      <div className="settings-row">
        <span>
          {site.name}{" "}
          <span className="muted">
            {site.email ? (site.checkedAt ? `上次同步檢查 ${fmt(site.checkedAt)}${site.ok === false ? "（失敗，見老師的同步紀錄）" : ""}` : "還沒同步過") : "尚未連線"}
          </span>
        </span>
      </div>
      <div className="platform-site-edit">
        <label className="field">
          <span>老師在研究平台用的 Email</span>
          <input type="email" value={email} autoComplete="off" spellCheck={false} placeholder="teacher@example.edu.tw"
            disabled={busy || !available} onChange={(e) => edit(e.target.value)} />
        </label>
        <div className="settings-actions">
          {available && (!changed || !verified) && (
            <Button variant="surface" color="gray" disabled={busy || !address} onClick={test}>測試連線</Button>
          )}
          {site.email && !changed && (
            <Button variant="surface" color="gray" disabled={busy} onClick={() => edit("")}>解除對應</Button>
          )}
          {changed && !replacing && verified && (
            <Button color="orange" disabled={busy} onClick={save}>{busy ? "處理中" : "儲存對應"}</Button>
          )}
        </div>
      </div>
      {note && (
        <p className={"settings-status " + (note.ok ? "settings-ok" : "error-text")} role="status">
          {note.text}
        </p>
      )}
      {replacing && (
        <div className="platform-confirm">
          <div className="small-note warn-note">
            這會從草稿和公開網站移除原連線自動加入的成員與成果，並停用舊預覽連結。其他草稿不會一起發布。手動加入的資料和老師簡介請另行核對。
          </div>
          <label>
            <input type="checkbox" disabled={busy} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>我已確認要解除「{site.name}」與 {site.email} 的連線。</span>
          </label>
          <div className="settings-actions">
            <Button variant="surface" color="gray" disabled={busy} onClick={() => edit(site.email)}>保留原連線</Button>
            <Button color="orange" disabled={busy || !confirmed || (!!address && !verified)} onClick={save}>
              {busy ? "處理中" : address ? "確認更換老師" : "確認解除對應"}
            </Button>
          </div>
        </div>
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
  return (
    <div className="settings-card">
      <section>
        <h2>每個網站對應的老師</h2>
        <p className="small-note">
          {view.available
            ? "填寫老師的登入 Email，按「測試連線」核對姓名與筆數，再儲存。連線後會同步已核准公開的書目、同意公開的成員和老師簡介。"
            : "目前沒有 LAB_PLATFORM 服務綁定。既有的網站仍可解除對應以保護個資。要建立新連線，請先依 cloud/README.md「研究平台整合」接上服務。"}
        </p>
        {view.sites.filter((s) => view.available || s.email).map((s) => (
          <SiteRow key={s.id} p={p} site={s} available={view.available} onSaved={setView} />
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
