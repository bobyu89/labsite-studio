// 排程發布 is an approval for this exact draft and live version. A later edit or
// withdrawal stops the job until the teacher reviews the new version.
import { expectedVersion, getSite, publish, roleOf, setSetting, getSettings, saveReleaseSetting, RepoError } from "./repo.js";

export const SCHEDULE_ACTOR = "LabSite 排程發布";
const DAY = 86400000;

export async function setSchedule(env, site, at, by, now = Date.now()) {
  const when = Number(at);
  if (!Number.isFinite(when) || when < now + 60_000) throw new RepoError(400, "請選一個未來的時間（至少一分鐘後）。");
  if (when > now + 90 * DAY) throw new RepoError(400, "最多只能預約 90 天內。");
  if (!site.draft_commit) throw new RepoError(409, "請先保存一個版本。");
  const value = { id: crypto.randomUUID(), at: when, by, setAt: now, expected:expectedVersion(site) };
  await saveReleaseSetting(env, site, {
    key: "schedule:" + site.id, value, actor: by, now, kind: "schedule_set", detail: new Date(when).toISOString(),
  });
  return value;
}

export async function cancelSchedule(env, site, by, now = Date.now(), expected) {
  const key = "schedule:" + site.id;
  const previous = (await getSettings(env, [key]))[key];
  const current = JSON.parse(previous || "null");
  if (!current || (expected !== undefined && expected !== (current.id ?? current.setAt)))
    throw new RepoError(409, "預約已變更，請重新查看。");
  await saveReleaseSetting(env, site, { key, value: null, previous, actor: by, now, kind: "schedule_cancel" });
}

// Every due schedule: publish, then clear it (and any 請老師發布 request).
// A failure is kept on the schedule with its reason and not retried.
export async function runSchedules(env, now = Date.now()) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'schedule:%'").all();
  const done = [];
  for (const row of results) {
    let s;
    try {
      s = JSON.parse(row.value);
    } catch {
      continue;
    }
    if (!s || s.error || s.at > now) continue;
    const siteId = row.key.slice("schedule:".length);
    const site = await getSite(env, siteId);
    if (!site) {
      await setSetting(env, row.key, null);
      continue;
    }
    try {
      if (!s.expected?.draft || site.draft_commit !== s.expected.draft || site.published_commit !== s.expected.published)
        throw new RepoError(409, "預約後版本有變動或未指定版本，請重新確認並預約。");
      if (!s.by || (await roleOf(env,site,s.by)) !== "editor")
        throw new RepoError(403, "原預約者已無發布權限，請由老師重新預約。");
      await publish(env, site.id, s.expected.draft, { actor: `${SCHEDULE_ACTOR}（${s.by}）`, now, editor:s.by,
        expected:s.expected, schedule:row.value, clearRequests:true });
      done.push({ slug: site.slug, status: "published" });
    } catch (e) {
      // A cancellation, another successful runner or a replacement schedule must win over an old failure.
      const error = e instanceof RepoError ? e.message : "發布失敗，請檢查網站並重新預約。";
      const marked = await env.DB.prepare("UPDATE settings SET value=?,updated_at=?,updated_by=? WHERE key=? AND value=?")
        .bind(JSON.stringify({ ...s, error }), now, SCHEDULE_ACTOR, row.key, row.value).run();
      if (marked.meta.changes) done.push({ slug: site.slug, status: "error" });
    }
  }
  return done;
}
