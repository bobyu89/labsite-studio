// Calendar decisions for the authenticated editor and the in-memory demo.
// A lab's private follow-up date never changes the public application deadline.
import { taipeiDate, validDate } from "./admissions.js";

export const REVIEW_SOURCES = {
  principal: "主持人確認",
  meeting: "研究室會議",
  department: "系所公告",
  guide: "招生簡章",
};

export function shiftDay(day, amount) {
  return new Date(Date.parse(day) + amount * 86400000).toISOString().slice(0, 10);
}

// Only the public statements, their language and the locations participate.
// The same copy on another page counts. Unrelated changes to a page do not.
export function intakeSummary(index) {
  const groups = new Map();
  const pages = new Set();
  for (const { lang, text, path, label } of index.slots) {
    const id = JSON.stringify([lang, text]);
    if (!groups.has(id)) groups.set(id, { lang, text, locations: [] });
    groups.get(id).locations.push({ path, label });
    pages.add(path);
  }
  const lines = [...groups.values()];
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  for (const line of lines) line.locations.sort((a, b) => compare(a.path, b.path) || compare(a.label, b.label));
  lines.sort((a, b) => compare(b.lang, a.lang) || compare(a.text, b.text));
  return {
    count: index.slots.length, pages: pages.size, lines,
    deadline: index.deadline || "",
    inconsistent: index.issues.some((i) => i.kind !== "expired"),
  };
}

export function intakeIdentity(summary) {
  return JSON.stringify([summary.deadline, summary.inconsistent, summary.lines.map(({ lang, text, locations }) =>
    [lang, text, locations.map(({ path, label }) => [path, label])])]);
}

export function reviewProblem(live, today = taipeiDate()) {
  if (!live?.count) return "公開版目前沒有可核對的招生欄位。";
  if (live.inconsistent) return "公開版有空白、格式或內容不一致的欄位，請先核對各頁並發布修正。";
  if (live.deadline && live.deadline < today) return "公開版的招生截止日已過。更新內容並發布後才能登記核對。";
  return "";
}

export function reviewInputError({ source, nextDate }, today = taipeiDate()) {
  if (typeof source !== "string" || !Object.hasOwn(REVIEW_SOURCES, source)) return "請選擇本次核對的依據。";
  if (typeof nextDate !== "string" || (nextDate && (!validDate(nextDate) || nextDate <= today)))
    return "請填寫台北時間明天以後的核對日，或留白。";
  return "";
}

// Due dates are intentionally evaluated at display time. A page left open
// across midnight, or a previous release made public again, stays accurate.
export function intakeReminder(live, review, today = taipeiDate()) {
  if (!live) return null;
  const day = live.deadline;
  if (day && day < today)
    return { kind: "expired", text: "公開版招生截止日已過（" + day + "）" };
  if (live.inconsistent)
    return { kind: "conflict", text: "公開版有招生欄位需要核對" };
  if (review && !review.matches)
    return { kind: "changed", text: live.count ? "公開版招生資訊與上次核對時不同" : "公開版已找不到上次核對的招生欄位" };
  if (review?.nextDate && review.nextDate <= today)
    return { kind: "due", text: "招生資訊已到核對日（" + review.nextDate + "）" };
  if (day && day <= shiftDay(today, 7))
    return { kind: "soon", text: day === today ? "公開版招生今天截止（" + day + "）" : "公開版招生將於 " + day + " 截止" };
  return null;
}
