// 方案: what each plan includes. A plan belongs to a site (the admin sets it
// in 我的網站 › 方案); a Max site may have further sites that share its plan.
// Everything is 公測版 until the admin says otherwise — 公測版 is how the
// platform behaved before plans: every feature, no monthly cap.
// Shared by the server (limits are enforced there) and the editor (what to show).

// Features a plan may include (進階功能).
export const FEATURES = {
  commands: "AI 助手的設計規範指令",
  find: "AI 上網找老師",
  schedule: "預約時間發布",
  preview: "草稿分享連結",
  comments: "在頁面上留言",
  stats30: "30 天造訪統計",
  papers: "新論文自動上架",
  report: "年度成果報告",
  social: "社群貼文",
  forms: "招生報名表",
  ask: "訪客問答小幫手",
};
const ALL = Object.keys(FEATURES);
// 訪客問答 answers anyone who visits, on the site's points: Max only.
const PRO = ALL.filter((f) => f !== "ask");

// maxTier: the strongest model tier the assistant may use (aiModels.js: 1 快速 … 4 最強).
// monthlyPoints null = no monthly cap; dailyPoints null = the platform's daily setting.
export const PLANS = {
  beta: { name: "公測版", monthlyPoints: null, dailyPoints: null, members: 40, sites: 1, maxTier: 4, features: ALL, badge: false, domain: true },
  free: { name: "免費版", monthlyPoints: 40, dailyPoints: 20, members: 3, sites: 1, maxTier: 2, features: [], badge: true, domain: false },
  pro: { name: "Pro", monthlyPoints: 300, dailyPoints: 80, members: 15, sites: 1, maxTier: 3, features: PRO, badge: false, domain: true },
  max: { name: "Max", monthlyPoints: 1000, dailyPoints: 240, members: 50, sites: 3, maxTier: 4, features: ALL, badge: false, domain: true },
};
export const PLAN_IDS = Object.keys(PLANS);
export const DEFAULT_PLAN = "beta";

// The plan a stored record gives right now. A paid plan past its date falls
// back to 免費版 (the site stays online); a record that makes no sense is 公測版.
// record: { plan, until } → { id, ...PLANS[id], until, expired }
export function planOf(record, now = Date.now()) {
  const id = PLAN_IDS.includes(record?.plan) ? record.plan : DEFAULT_PLAN;
  const until = Number.isFinite(record?.until) && record.until > 0 ? record.until : null;
  const expired = !!until && until < now && id !== "free" && id !== "beta";
  const use = expired ? "free" : id;
  return { id: use, ...PLANS[use], until: expired ? null : until, expired, was: expired ? id : null };
}

export const hasFeature = (plan, feature) => plan.features.includes(feature);

// The plan that first includes something, for "升級到 … 就可以用".
export const planWith = (feature) => (PLANS.pro.features.includes(feature) ? "Pro" : "Max");

// A hostname the admin typed → "wanglab.tw", or null if it is not a plain hostname.
export function cleanDomain(raw) {
  const host = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\.$/, "");
  if (!host) return "";
  if (host.length > 253 || !/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(host)) return null;
  if (/\.workers\.dev$|^localhost$|\.local$/.test(host)) return null;
  return host;
}
