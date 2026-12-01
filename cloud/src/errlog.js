// 最近的錯誤: the last server-side failures (5xx), kept in D1 so the admin can
// see why "AI 不能用" without asking the teacher for another photo. For an AI
// failure it holds what the AI service answered (status, error type, its own
// message), which the teacher is never shown. Newest first; a short list, not
// an archive. Never holds a key or a password. It does not record what the
// teacher typed either, except where the AI service quotes a request back in
// its own error message. Two errors in the same instant can leave one entry
// (read, add, write back): fine for a list that answers "what went wrong".
import { getSettings, setSetting } from "./repo.js";

const KEY = "errors";
export const ERRORS_KEPT = 40;
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// Keys never belong in a log, even when a service echoes one back.
const scrub = (s) => s.replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-…").replace(/AIza[A-Za-z0-9_-]{10,}/g, "AIza…");

export async function recentErrors(env) {
  try {
    const list = JSON.parse((await getSettings(env, [KEY]))[KEY] || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

// entry: { status, method, path, message, detail, colo, country, user }
export async function recordError(env, entry, now = Date.now()) {
  try {
    const row = {
      at: now,
      status: Number(entry.status) || 500,
      method: clip(entry.method, 8),
      path: clip(entry.path, 120),
      message: scrub(clip(entry.message, 300)),
      detail: scrub(clip(entry.detail, 400)),
      colo: clip(entry.colo, 8),
      country: clip(entry.country, 4),
      user: clip(entry.user, 120),
    };
    const list = [row, ...(await recentErrors(env))].slice(0, ERRORS_KEPT);
    await setSetting(env, KEY, JSON.stringify(list), "system", now);
  } catch {
    /* a log that cannot be written must not turn one error into two */
  }
}

export const clearErrors = (env) => setSetting(env, KEY, null);
