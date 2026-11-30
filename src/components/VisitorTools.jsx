// 招生報名表 and 訪客問答 (teachers only).
//   FormInbox:   turn the form on, choose its page and wording; read, mark,
//                delete and download what visitors sent.
//   AskSettings: turn the question window on, set its greeting; see what
//                visitors asked and what the site could not answer.
// Both are added to the public site as it is served, so they show there at
// once and not in the editor's preview.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";
import { DownloadSimple, Trash, Check, ArrowSquareOut } from "@phosphor-icons/react";
import { Modal } from "./ui";

const when = (t) => new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(t);
const csvCell = (v) => {
  const s = String(v ?? "");
  // A cell that starts like a formula is not run by Excel.
  return '"' + (/^[=+\-@]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"';
};

function useLoad(open, load) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!open) return;
    setData(null);
    setError(null);
    load().then(setData).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return [data, setData, error, setError];
}

export function FormInbox({ p, open, onClose }) {
  const siteId = p.cloudSite?.id;
  const [data, setData, error, setError] = useLoad(open, () => p.cloudCalls.formInbox(siteId));
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const pages = (p.pages || []).filter((x) => !x.startsWith("en/") && /\.html?$/i.test(x));
  // A page that exists: the saved one, else the contact / join page, else the home page.
  const fit = (page) => (pages.includes(page) ? page : pages.find((x) => /contact|join|recruit|apply/i.test(x)) || pages.find((x) => /^index\.html?$/i.test(x)) || pages[0] || page);
  useEffect(() => {
    if (data?.settings) setForm((f) => f || { ...data.settings, page: fit(data.settings.page) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);
  useEffect(() => {
    if (!open) setForm(null);
    setNote(null);
  }, [open]);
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
  const save = (patch = {}) =>
    run(async () => {
      const next = { ...form, ...patch };
      const r = await p.cloudCalls.saveForm(siteId, next);
      setForm(r.settings);
      setNote(r.settings.on ? "報名表已經出現在公開網站上了。" : "報名表已經關閉，公開網站上看不到了。");
    });
  const mark = (e) => run(async () => { setData({ ...data, ...(await p.cloudCalls.markFormEntry(siteId, e.id, !e.read)) }); p.refreshCloud?.(); });
  const remove = (e) => run(async () => { setData({ ...data, ...(await p.cloudCalls.deleteFormEntry(siteId, e.id)) }); p.refreshCloud?.(); });
  const download = () => {
    const rows = [["時間", "姓名", "Email", "學校或單位", "身分", "留言", "頁面"], ...data.entries.map((e) => [when(e.at), e.name, e.email, e.school, e.role, e.message, e.page])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = "form-entries.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const url = p.cloudSite?.url && form ? p.cloudSite.url + form.page + "#labsite-form" : null;

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="招生報名表" description="在公開網站的一頁最下方放一張表單，有興趣的學生留下姓名、Email、學校和想了解的事。資料只有這個網站的老師看得到，最多保存一年。" wide>
      <div className="visitor-tools">
        {!form && !error && <p className="muted">正在讀取…</p>}
        {form && (
          <section className="visitor-settings">
            <label className="settings-check">
              <input type="checkbox" checked={form.on} disabled={busy} onChange={(e) => save({ on: e.target.checked })} />
              <span>
                <strong>在公開網站顯示報名表</strong>
              </span>
            </label>
            <label className="field">
              <span>放在哪一頁（英文頁會顯示英文版）</span>
              <select value={form.page} disabled={busy} onChange={(e) => setForm({ ...form, page: e.target.value })}>
                {pages.map((x) => (
                  <option key={x} value={x}>
                    {p.labelOf ? p.labelOf(x) : x}（{x}）
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>標題（留白 = 報名／詢問）</span>
              <input value={form.title} maxLength={40} disabled={busy} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <label className="field">
              <span>說明（留白 = 預設的一句話）</span>
              <textarea rows={2} value={form.intro} maxLength={300} disabled={busy} onChange={(e) => setForm({ ...form, intro: e.target.value })} />
            </label>
            <div className="button-row">
              <Button size="2" disabled={busy} onClick={() => save()}>
                儲存設定
              </Button>
              {form.on && url && (
                <a className="text-link" href={url} target="_blank" rel="noreferrer">
                  <ArrowSquareOut size={14} /> 到公開網站看表單
                </a>
              )}
            </div>
            <p className="small-note">表單不在網站檔案裡，是訪客打開網頁時加上去的：開啟或關閉立刻生效，不用按發布；編輯畫面的預覽看不到。表單下方有個資使用的說明，訪客要勾選同意才能送出。</p>
          </section>
        )}
        {note && (
          <p className="settings-ok" role="status">
            {note}
          </p>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {data && (
          <section>
            <div className="visitor-head">
              <h3>
                收到的報名與詢問（{data.entries.length}）
              </h3>
              {data.entries.length > 0 && (
                <Button size="1" variant="soft" onClick={download}>
                  <DownloadSimple size={14} /> 下載 CSV
                </Button>
              )}
            </div>
            {data.entries.length === 0 && <p className="muted">還沒有人填。</p>}
            <ul className="visitor-list">
              {data.entries.map((e) => (
                <li key={e.id} className={e.read ? "is-read" : ""}>
                  <div className="visitor-entry-head">
                    <strong>{e.name}</strong>
                    <a href={"mailto:" + e.email}>{e.email}</a>
                    <span className="muted">
                      {[e.school, e.role].filter(Boolean).join("・")}・{when(e.at)}
                    </span>
                  </div>
                  <p>{e.message}</p>
                  <div className="visitor-entry-actions">
                    <button type="button" className="text-link" disabled={busy} onClick={() => mark(e)}>
                      <Check size={14} /> {e.read ? "標成未讀" : "標成已讀"}
                    </button>
                    <button type="button" className="text-link muted" disabled={busy} onClick={() => remove(e)}>
                      <Trash size={14} /> 刪除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}

export function AskSettings({ p, open, onClose }) {
  const siteId = p.cloudSite?.id;
  const [data, , error, setError] = useLoad(open, () => p.cloudCalls.askInfo(siteId));
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  useEffect(() => {
    if (data?.settings) setAsk((a) => a || data.settings);
  }, [data]);
  useEffect(() => {
    if (!open) setAsk(null);
    setNote(null);
  }, [open]);
  const save = async (patch = {}) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await p.cloudCalls.saveAsk(siteId, { ...ask, ...patch });
      setAsk(r.settings);
      setNote(r.settings.on ? "訪客問答已經出現在公開網站的右下角。" : "訪客問答已經關閉。");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const missed = (data?.questions || []).filter((q) => !q.found);

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="訪客問答小幫手" description="公開網站右下角多一個「問問這個研究室」。訪客提問，AI 只根據你已經發布的網站內容回答；網站沒寫的，它會說沒寫，並請訪客直接聯絡研究室。" wide>
      <div className="visitor-tools">
        {!ask && !error && <p className="muted">正在讀取…</p>}
        {ask && (
          <section className="visitor-settings">
            <label className="settings-check">
              <input type="checkbox" checked={ask.on} disabled={busy} onChange={(e) => save({ on: e.target.checked })} />
              <span>
                <strong>在公開網站顯示訪客問答</strong>
              </span>
            </label>
            <label className="field">
              <span>開場白（留白 = 預設的一句話；英文頁用英文預設）</span>
              <input value={ask.greeting} maxLength={120} disabled={busy} onChange={(e) => setAsk({ ...ask, greeting: e.target.value })} placeholder="你好！可以問我關於這個研究室的問題。" />
            </label>
            <div className="button-row">
              <Button size="2" disabled={busy} onClick={() => save()}>
                儲存設定
              </Button>
              {ask.on && p.cloudSite?.url && (
                <a className="text-link" href={p.cloudSite.url} target="_blank" rel="noreferrer">
                  <ArrowSquareOut size={14} /> 到公開網站試試看
                </a>
              )}
            </div>
            <ul className="plain small-note">
              <li>每個問題用 1 點 AI 點數（算在這個網站的點數裡），每天最多回答 60 個問題；點數或上限用完時，會請訪客改用網站上的聯絡方式。</li>
              <li>AI 不會答應錄取、職缺或回信，也不提供醫療或照護建議；視窗上寫明「AI 依本網站內容回答，可能有誤」。</li>
              <li>訪客的問題會記錄在下面，不記錄是誰問的。開啟、關閉立刻生效，不用按發布。</li>
            </ul>
          </section>
        )}
        {note && (
          <p className="settings-ok" role="status">
            {note}
          </p>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {data && (
          <section>
            <div className="visitor-head">
              <h3>訪客問了什麼（最近 {data.questions.length} 個）</h3>
            </div>
            {missed.length > 0 && <p className="small-note warn-note">有 {missed.length} 個問題網站上沒有寫到答案（標示「網站沒寫」）。把這些內容補上網站，下次就答得出來。</p>}
            {data.questions.length === 0 && <p className="muted">還沒有人問。</p>}
            <ul className="visitor-list">
              {data.questions.map((q, i) => (
                <li key={i}>
                  <p>
                    {!q.found && <span className="plan-chip">網站沒寫</span>} {q.q}
                  </p>
                  <span className="muted">{when(q.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}
