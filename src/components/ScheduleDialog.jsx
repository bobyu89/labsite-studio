// The approved version is frozen at review. The Worker rechecks both pointers and the editor role.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";
import { CalendarCheck } from "@phosphor-icons/react";
import { Modal } from "./ui";

const pad = (n) => String(n).padStart(2, "0");
const local = (t) => {
  const d = new Date(t+8*3600_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
export const scheduleText = (t) =>
  new Intl.DateTimeFormat("zh-TW", { timeZone:"Asia/Taipei", month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" }).format(t);

export default function ScheduleDialog({ p, expected, open, onClose }) {
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!open) return;
    // Tomorrow at 9:00 by default.
    setWhen(local(Date.now() + 86400000).slice(0,10) + "T09:00");
    setError(null);
  }, [open]);
  const at = when ? new Date(when + "+08:00").getTime() : NaN;
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!expected?.draft || p.anyDirty) throw new Error("請先保存修改，重新確認發布內容。");
      await p.cloudCalls.schedulePublish(p.cloudSite.id, at, expected);
      await p.refreshCloud();
      p.notify(`已預約 ${scheduleText(at)} 發布。預約後如有修改，請重新確認。`);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="預約時間發布" description={`只發布你剛才確認的內容（版本 ${expected?.draft?.slice(0,7) || ""}）。`}>
      <div className="schedule-dialog">
        <label className="field">
          <span>發布時間（台北時間）</span>
          <input type="datetime-local" value={when} min={local(Date.now() + 120000)} onChange={(e) => setWhen(e.target.value)} />
        </label>
        <ul className="small-note schedule-notes">
          <li>系統每 10 分鐘檢查一次，最多晚 10 分鐘上線。</li>
          <li>預約後又改了內容（或有人先發布了），這個預約就不會執行，畫面上方會提醒你重新預約。</li>
          <li>時間到之前按「發布」，預約會自動取消。</li>
        </ul>
        {error && <p className="small-note error-text">{error}</p>}
        <div className="quick-add-actions">
          <Button size="3" color="orange" disabled={busy || !Number.isFinite(at) || at < Date.now() + 60000} onClick={go}>
            <CalendarCheck size={18} /> 預約在 {Number.isFinite(at) ? scheduleText(at) : "…"} 發布
          </Button>
        </div>
      </div>
    </Modal>
  );
}
