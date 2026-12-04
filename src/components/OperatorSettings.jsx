// 營運者資訊 (平台設定): who runs the platform. Shown on the 隱私權政策,
// 服務條款 and 退款與取消說明 pages (/legal/…), so it is filled in here and
// never written into the code.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";

const EMPTY = { name: "", email: "", address: "", taxId: "" };

export default function OperatorSettings({ p }) {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  useEffect(() => {
    p.cloudCalls
      .operator()
      .then((r) => {
        setForm({ ...EMPTY, ...r.operator });
        setSaved({ ...EMPTY, ...r.operator });
      })
      .catch(() => setNote({ ok: false, text: "讀不到營運者資訊，請重新整理頁面。" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!form) return note ? <p className="error-text">{note.text}</p> : <p className="muted">正在讀取營運者資訊…</p>;

  const set = (key) => (e) => {
    setForm({ ...form, [key]: e.target.value });
    setNote(null);
  };
  const changed = Object.keys(EMPTY).some((k) => form[k].trim() !== saved[k]);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { operator } = await p.cloudCalls.saveOperator(form);
      setForm({ ...EMPTY, ...operator });
      setSaved({ ...EMPTY, ...operator });
      setNote({ ok: true, text: "已儲存，三份文件已經更新。" });
    } catch (err) {
      setNote({ ok: false, text: err.message || "沒有存成功，請再試一次。" });
    } finally {
      setBusy(false);
    }
  };
  const missing = !saved.name || !saved.email;
  return (
    <form className="settings-card" onSubmit={save}>
      <section>
        <h2>誰在營運這個平台</h2>
        <p className="settings-status">
          {missing ? (
            <strong>還沒填寫。隱私權政策上會寫「營運者尚未提供聯絡 Email」，請盡快補上。</strong>
          ) : (
            "這些資料會公開顯示在隱私權政策、服務條款與退款說明上，讓使用者知道平台由誰負責、要找誰。"
          )}
        </p>
        <label className="field">
          <span>名稱（個人姓名或單位名稱）</span>
          <input value={form.name} maxLength={80} autoComplete="organization" required onChange={set("name")} />
        </label>
        <label className="field">
          <span>聯絡 Email</span>
          <input type="email" value={form.email} maxLength={200} autoComplete="email" required spellCheck={false} onChange={set("email")} />
        </label>
        <p className="small-note">這個 Email 會公開，任何人都看得到，使用者會寄信到這裡要求查詢或刪除資料。建議用專門收這類信的信箱，不要用私人信箱。</p>
        <label className="field">
          <span>地址（可不填）</span>
          <input value={form.address} maxLength={160} autoComplete="street-address" onChange={set("address")} />
        </label>
        <label className="field">
          <span>統一編號（可不填）</span>
          <input value={form.taxId} maxLength={20} inputMode="numeric" autoComplete="off" onChange={set("taxId")} />
        </label>
        <div className="settings-actions">
          <Button type="submit" color="orange" disabled={busy || !changed}>
            {busy ? "處理中" : "儲存"}
          </Button>
          <a className="text-link" href="/legal/privacy" target="_blank" rel="noopener noreferrer">
            看隱私權政策
          </a>
          <a className="text-link" href="/legal/terms" target="_blank" rel="noopener noreferrer">
            看服務條款
          </a>
          <a className="text-link" href="/legal/refund" target="_blank" rel="noopener noreferrer">
            看退款說明
          </a>
        </div>
        {note && (
          <p className={"settings-status " + (note.ok ? "settings-ok" : "error-text")} role="status">
            {note.text}
          </p>
        )}
      </section>
    </form>
  );
}
