// 邀請老師自己建立網站: the admin gives a teacher a link; the teacher signs in
// with it, sets a password (that is the sign-up) and then runs the 建立網站精靈
// on their own. The grant allows exactly one site, made from the wizard, with
// a set number of AI 點數 (aiUsed counts points); the new site is theirs (成員，老師).
//
// Stored in settings as build:<email> = { by, at, expiresAt, aiUsed, siteId }.
import { RepoError, getSettings, setSetting } from "./repo.js";
import { BUILD_POINTS } from "../../src/site/aiPoints.js";
export { BUILD_POINTS };

export const BUILD_TTL = 30 * 24 * 3600 * 1000; // time to finish the wizard
const key = (email) => "build:" + String(email || "").trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function grantBuild(env, email, by, now = Date.now()) {
  const e = String(email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new RepoError(400, "Email 格式不正確：" + (email || ""));
  const grant = { by, at: now, expiresAt: now + BUILD_TTL, aiUsed: 0, siteId: null };
  await setSetting(env, key(e), JSON.stringify(grant), by, now);
  return { email: e, ...grant };
}

async function readGrant(env, email) {
  const raw = (await getSettings(env, [key(email)]))[key(email)];
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// → { expiresAt, aiLeft } while the teacher may still build; null otherwise.
export async function buildState(env, email, now = Date.now()) {
  const g = await readGrant(env, email);
  if (!g || g.siteId || !(g.expiresAt > now)) return null;
  return { expiresAt: g.expiresAt, aiLeft: Math.max(0, BUILD_POINTS - (g.aiUsed || 0)) };
}

// One wizard AI request worth `points`: refused when the grant is missing, used or spent.
// charge: false only checks. The API checks first and charges once the AI has
// answered, so a request that failed (AI service down, refused) costs nothing.
// charge "settle": the AI has already answered, so the points are taken even if
// another request used up the rest meanwhile (two at once both pass the check).
export async function useBuildAi(env, email, points = 1, now = Date.now(), charge = true) {
  const g = await readGrant(env, email);
  if (!g || g.siteId || !(g.expiresAt > now)) throw new RepoError(403, "只有管理者，或收到「建立網站」邀請的老師可以使用精靈。");
  if (charge === "settle") return setSetting(env, key(email), JSON.stringify({ ...g, aiUsed: Math.min(BUILD_POINTS, (g.aiUsed || 0) + points) }), email, now);
  if ((g.aiUsed || 0) + points > BUILD_POINTS)
    throw new RepoError(429, `精靈的 AI 點數（${BUILD_POINTS} 點）已經用完。可以直接建立網站，之後在編輯畫面再請 AI 助手修改；或請管理者重新邀請。`);
  if (charge) await setSetting(env, key(email), JSON.stringify({ ...g, aiUsed: (g.aiUsed || 0) + points }), email, now);
}

export async function finishBuild(env, email, siteId, now = Date.now()) {
  const g = await readGrant(env, email);
  if (g) await setSetting(env, key(email), JSON.stringify({ ...g, siteId }), email, now);
}

export async function cancelBuild(env, email) {
  await setSetting(env, key(email), null);
}

// For the admin: every invitation, newest first, with what became of it.
export async function buildInvites(env, now = Date.now()) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'build:%'").all();
  return results
    .map((r) => {
      let g = {};
      try {
        g = JSON.parse(r.value);
      } catch {
        /* keep {} */
      }
      const state = g.siteId ? "built" : g.expiresAt > now ? "waiting" : "expired";
      return { email: r.key.slice(6), at: g.at, expiresAt: g.expiresAt, aiUsed: g.aiUsed || 0, siteId: g.siteId || null, state };
    })
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}
