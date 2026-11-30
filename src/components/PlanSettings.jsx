// 方案 on a site's card (我的網站).
//   PlanLine:  everyone sees the site's plan and this month's AI 點數.
//   PlanPanel: the admin sets the plan, its end date and the site's own
//              domain — the manual "開通" until online payment exists.
import React, { useState } from "react";
import { Button } from "@radix-ui/themes";
import { PLANS, PLAN_IDS, FEATURES } from "../site/plans.js";

const day = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "numeric", day: "numeric" }).format(t) : "");
// <input type="date"> value ↔ the end of that day in Taiwan.
const toInput = (t) => (t ? new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10) : "");
const fromInput = (v) => (v ? Date.parse(v + "T23:59:59+08:00") : null);

export function PlanLine({ plan }) {
  if (!plan) return null;
  const m = plan.monthly;
  const low = m && m.used >= m.limit * 0.8;
  return (
    <p className="site-plan">
      <span className={"plan-chip plan-chip--" + plan.id}>{plan.name}</span>
      {m ? (
        <span className={low ? "plan-low" : ""}>
          本月 AI 點數 {m.used}／{m.limit}
        </span>
      ) : (
        <span className="muted">AI 點數不限每月額度</span>
      )}
      {plan.until && <span className="muted">・到 {day(plan.until)}</span>}
      {plan.expired && <span className="plan-low">・{plan.was} 方案已到期，目前是免費版（網站照常公開）</span>}
      {plan.child && <span className="muted">・和主要網站共用方案</span>}
    </p>
  );
}

const describe = (id) => {
  const x = PLANS[id];
  return [
    x.monthlyPoints == null ? "AI 點數不限每月額度" : `每月 ${x.monthlyPoints} 點、每天 ${x.dailyPoints} 點`,
    `模型到「${["", "快速", "一般", "強", "最強"][x.maxTier]}」級`,
    `成員 ${x.members} 人`,
    x.sites > 1 ? `${x.sites} 個網站` : "1 個網站",
    x.features.length ? "含進階功能" : "不含進階功能",
    x.badge ? "頁尾顯示 Made with LabSite" : "頁尾沒有標示",
    x.domain ? "可以用自己的網域" : "用平台網址",
  ].join("・");
};

export function PlanPanel({ p, site }) {
  const plan = site.plan;
  const [id, setId] = useState(plan.expired ? "free" : plan.id);
  const [until, setUntil] = useState(toInput(plan.until));
  const [domain, setDomain] = useState(plan.host || "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const save = async () => {
    setBusy(true);
    setNote(null);
    try {
      const body = plan.child ? { domain: domain.trim() } : { plan: id, until: id === "free" || id === "beta" ? null : fromInput(until), domain: PLANS[id].domain ? domain.trim() : "" };
      await p.cloudCalls.setSitePlan(site.id, body);
      await p.refreshCloud();
      setNote({ ok: true, text: "已更新方案。" });
    } catch (e) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="plan-panel">
      <h4>方案</h4>
      {plan.child ? (
        <p className="small-note">這個網站和同一位老師的主要網站共用 {plan.name} 方案，要改方案請到主要網站。</p>
      ) : (
        <>
          <div className="plan-options" role="radiogroup" aria-label="這個網站的方案">
            {PLAN_IDS.map((k) => (
              <label key={k} className={"plan-option" + (id === k ? " on" : "")}>
                <input type="radio" name={"plan-" + site.id} checked={id === k} disabled={busy} onChange={() => setId(k)} />
                <span>
                  <strong>{PLANS[k].name}</strong>
                  <small>{describe(k)}</small>
                </span>
              </label>
            ))}
          </div>
          {id !== "free" && id !== "beta" && (
            <label className="field plan-field">
              <span>到期日（留白 = 不會到期；到期後自動變成免費版，網站照常公開）</span>
              <input type="date" value={until} disabled={busy} onChange={(e) => setUntil(e.target.value)} />
            </label>
          )}
        </>
      )}
      {(plan.child ? plan.domain : PLANS[id].domain) && (
        <label className="field plan-field">
          <span>這個網站自己的網域（留白 = 用平台網址）</span>
          <input type="text" inputMode="url" placeholder="例如 wanglab.tw" value={domain} disabled={busy} onChange={(e) => setDomain(e.target.value)} />
          <small className="muted">
            先在 Cloudflare 買好網域，並在 Workers &amp; Pages › labsite-sites › Domains 加上這個網域（帶 www 的也加一個），再填在這裡。步驟見交接文件。
          </small>
        </label>
      )}
      <div className="button-row">
        <Button size="2" onClick={save} disabled={busy}>
          {busy ? "處理中" : "儲存方案"}
        </Button>
        {note && (
          <span className={note.ok ? "settings-ok" : "error-text"} role="status">
            {note.text}
          </span>
        )}
      </div>
      <details className="plan-features">
        <summary>進階功能包含哪些</summary>
        <p className="small-note">{Object.values(FEATURES).join("、")}。</p>
      </details>
    </div>
  );
}
