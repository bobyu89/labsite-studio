// 研究平台整合: LabSite and the lab's research platform (the `lab-platform`
// Worker on the same Cloudflare account) as one place for a teacher.
//
// Data comes over an RPC service binding — no secret, no public endpoint:
//
//   [[services]] binding = "LAB_PLATFORM"  service = "lab-platform"  entrypoint = "LabSiteBridge"
//   await env.LAB_PLATFORM.siteData(teacherEmail)  → SiteData | null
//
// (null: not an active teacher on the platform; the shape is in
// src/site/platformSync.js cleanSiteData.) Without the binding (local
// development, other deployments) every part of this is simply hidden.
//
// Which site is whose: settings platform:<siteId> = the teacher's platform
// email, set by an administrator. Sites without it are never touched.
//
// Sync (src/site/platformSync.js planSync) runs from the editor
// (從研究平台同步: preview, then a saved version the teacher publishes) and
// every hour from the cron: a version 「研究平台同步」 when something changed,
// published at once only when the site had nothing else waiting (the
// sheets.js rule). A person sync added whom the platform no longer returns
// (consent withdrawn) is removed from the draft AND from the public site
// right away: when the draft holds other unpublished work, the removal alone
// is applied to the published version as a version beside the draft
// (repo.js sideCommit) and that is published. Every sync that changed
// something, failed, or was started by hand is recorded (platform_syncs).
//
// Also here: GET /sso — sign in with the platform's Cloudflare Access login.
import { RepoError, getSite, resolveRef, commitChanges, publish, sideCommit, getSettings, setSetting, isAdmin, membershipsOf, logEvent, utf8 } from "./repo.js";
import { reportSiteResult } from "./receipts.js";
import { createSession, sessionCookie, SESSION_TTL, readCookie } from "./sessions.js";
import { verifyAccessJwt } from "./auth.js";
import { buildState } from "./build.js";
import { cleanSiteData, dataCounts, planSync, teacherProfile, sig, SYNC_ACTOR } from "../../src/site/platformSync.js";
import { changeLink, readTexts, reconciliation, withSyncLock } from "./platform-privacy.js";
export { assertPublishable } from "./platform-privacy.js";
import { cleanProfile } from "../../src/site/labProfile.js";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]+$/;
const CALL_TIMEOUT = 20_000;
export const platformAvailable = (env) => typeof env?.LAB_PLATFORM?.siteData === "function";

/* ------------------------------------------------------------ settings */
const readJson = async (env, key, fallback) => {
  const raw = (await getSettings(env, [key]))[key];
  try {
    const v = JSON.parse(raw || "null");
    return v && typeof v === "object" ? v : fallback;
  } catch {
    return fallback;
  }
};
export const platformEmailOf = async (env, siteId) => (await getSettings(env, ["platform:" + siteId]))["platform:" + siteId] || null;
const readState = (env, siteId) => readJson(env, "platform-state:" + siteId, {});

// Linking changes may withdraw previously synced content. An administrator must have
// reviewed the current teacher, even when clearing or replacing an old address.
export async function setPlatformEmail(env, siteId, email, actor, now = Date.now(), previous) {
  if (typeof email !== "string" && email !== null) throw new RepoError(400, "請填老師的 Email，或明確取消對應。");
  const e = String(email || "").trim().toLowerCase();
  if (e && !EMAIL_RE.test(e)) throw new RepoError(400, "請填寫有效的老師 Email。");
  return withSyncLock(env, siteId, async (lease) => {
    const old = await platformEmailOf(env, siteId);
    if ((previous || null) !== old) throw new RepoError(409, "網站對應已變更，請重新整理並確認目前的老師。");
    if (old === (e || null)) return;
    if (e && !await fetchSiteData(env, e))
      throw new RepoError(400, "研究平台找不到這位在職老師，這次沒有調整對應。");
    await changeLink(env, siteId, old, e, actor, now, lease);
    if (old) await reportSiteResult(env,siteId,"unlinked","disconnected",{},0,old);
  });
}

/* ---------------------------------------------------------------- data */
// The platform's data for a teacher: SiteData, or null when they are not an active teacher there.
export async function fetchSiteData(env, email) {
  if (!platformAvailable(env)) throw new RepoError(503, "這個 LabSite 沒有接上研究平台（缺少 LAB_PLATFORM 服務綁定）。");
  let timer;
  let raw;
  try {
    raw = await Promise.race([
      env.LAB_PLATFORM.siteData(String(email).trim().toLowerCase()),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new RepoError(504, "研究平台太久沒有回應，請稍後再試。")), CALL_TIMEOUT);
      }),
    ]);
  } catch (e) {
    if (e instanceof RepoError) throw e;
    throw new RepoError(502, "研究平台暫時無法提供資料，請稍後再試。網站內容保持不變。");
  } finally {
    clearTimeout(timer);
  }
  if (raw == null) return null;
  try {
    const data=cleanSiteData(raw);
    // Filtering an incomplete snapshot into an empty list could withdraw everybody. Refuse it instead.
    const validRows = (source,cleaned) => Array.isArray(source) && source.length===cleaned.length &&
      cleaned.every((item,i)=>item.id===source[i].id && !["__proto__","constructor","prototype"].includes(item.id)) &&
      new Set(cleaned.map(row=>row.id)).size===cleaned.length;
    if (!data.teacher.name || !validRows(raw.members,data.members) || !validRows(raw.publications,data.publications) ||
        raw.publications.some(p=>!["published","accepted"].includes(p.status)) || (raw.totals!=null && !data.complete))
      throw Object.assign(new Error("研究平台回傳的清單不完整，保留上一次內容。"), { rows: true });
    return data;
  } catch (e) {
    // Do not persist upstream text (even a malformed version field) in the sync log.
    // The admin's 最近的錯誤 gets only a classification of our own making.
    const v = raw?.version;
    const detail = typeof raw !== "object" ? "format" : v !== 1 ? "version:" + (Number.isInteger(v) ? v : "invalid") : e?.rows ? "rows" :
      `${e?.name || "Error"} ${String(e?.stack || "").split("\n").find((l) => /^\s*at /.test(l))?.trim() || ""}`.trim();
    throw Object.assign(new RepoError(502, "研究平台回傳的版本不符或清單不完整，保留上一次內容。"), { detail });
  }
}

// 測試連線 (admin): what the platform has for this email.
export async function testPlatform(env, email) {
  const e = String(email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new RepoError(400, "請先填老師在研究平台用的 Email。");
  const data = await fetchSiteData(env, e);
  if (!data) return { ok: false, found: false, text: "研究平台找不到這位在職老師（" + e + "）。請確認 Email 和研究平台上的一樣。" };
  const counts = dataCounts(data);
  return {
    ok: true,
    found: true,
    teacher: data.teacher.name,
    counts,
    text: `連線成功：${data.teacher.name || e}，論文 ${counts.publications} 篇、目前成員 ${counts.members} 位、畢業成員 ${counts.alumni} 位。`,
  };
}

const linked = async (env, site) => {
  const email = await platformEmailOf(env, site.id);
  if (!email) throw new RepoError(400, "這個網站還沒有對應研究平台的老師，請管理者在「平台設定 › 研究平台」設定。");
  return email;
};
const notFound = (email) => `研究平台找不到這位在職老師（${email}），這次沒有同步。`;
const sum = (c) => c.added + c.updated + c.removed;
const messageFor = (c) => "研究平台同步：" + [c.added && `新增 ${c.added}`, c.updated && `更新 ${c.updated}`, c.removed && `移除 ${c.removed}`].filter(Boolean).join("、");

/* -------------------------------------------------------------- preview */
// 從研究平台同步 › 預覽: what sync would change in the draft now. Nothing is saved.
// → { teacher, counts, changes, suggestions, files: [[path, status]], texts: { path: { before, after } } }
export async function previewSync(env, site) {
  const email = await linked(env, site);
  const data = await fetchSiteData(env, email);
  if (!data) throw new RepoError(404, notFound(email));
  if (!site.draft_commit) throw new RepoError(400, "這個網站還沒有任何內容。");
  const { tree } = await resolveRef(env, site, "draft");
  await import("./dom.js");
  const texts = await readTexts(env, tree);
  const {map}=await reconciliation(env,site.id,data,false);
  const plan = planSync({ texts, data, map, mode: "manual" });
  const paths = Object.keys(plan.texts).sort();
  return {
    teacher: data.teacher.name,
    generatedAt: data.generated_at,
    counts: plan.counts,
    changes: plan.changes,
    suggestions: plan.suggestions,
    files: paths.map((p) => [p, texts[p] === undefined ? "added" : "modified"]),
    texts: Object.fromEntries(paths.map((p) => [p, { before: texts[p] ?? null, after: plan.texts[p] }])),
  };
}

/* ----------------------------------------------------------------- sync */
async function record(env, siteId, row, now) {
  await env.DB.prepare(
    "INSERT INTO platform_syncs (site_id, created_at, source, actor, added, updated, removed, commit_id, published, pending, base_published, detail, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(siteId, now, row.source, row.actor || null, row.counts?.added || 0, row.counts?.updated || 0, row.counts?.removed || 0, row.commit || null, row.published || 0, row.pending || 0, row.basePublished || null, row.detail ? JSON.stringify(row.detail).slice(0, 20000) : null, row.error || null)
    .run();
}

// The teacher's profile goes into the lab profile too (研究室檔案), so the AI writes with it.
async function saveTeacher(env, siteId, teacher, now) {
  const key = "lab:" + siteId;
  const old = await readJson(env, key, {});
  const next = cleanProfile({ ...old, teacher: teacherProfile(teacher) });
  if (JSON.stringify(cleanProfile(old)) !== JSON.stringify(next)) await setSetting(env, key, JSON.stringify(next), SYNC_ACTOR, now);
}

// One sync of one site. source: "manual" (the editor's button, by `actor`) or
// "hourly". → { counts, changes, suggestions, commit, published, pending, error }
export async function runSync(env, siteOrId, options={}) {
  const site=typeof siteOrId==="string" ? await getSite(env,siteOrId) : siteOrId;
  if (!site) throw new RepoError(404,"找不到這個網站。");
  return withSyncLock(env, site.id, (lease) => syncLocked(env, site, options, lease));
}

async function syncLocked(env, site, options, lease) {
  const source=options.source ?? "manual";
  const email=await linked(env,site);
  const now=options.now ?? Date.now();
  let result;
  try {
    result=await applyPlatformSync(env,site,{...options,now,lease});
  } catch(e) {
    // Expose no exception text across the binding. Some errors can occur after the fetch.
    await reportSiteResult(env,site.id,source,"failed",{},0,email);
    const prev=await readState(env,site.id);
    if (prev.checkedAt!==now || prev.ok!==false) {
      const error=e instanceof RepoError && e.status===409 ? e.message : "同步未完成，請檢查網站版本與資料連線。";
      if (email===await platformEmailOf(env,site.id)) {
        await setSetting(env,"platform-state:"+site.id,JSON.stringify({...prev,checkedAt:now,ok:false,applied:null}),SYNC_ACTOR,now);
        await record(env,site.id,{source,actor:options.actor||SYNC_ACTOR,error},now);
      }
    }
    throw e;
  }
  if (env.LAB_PLATFORM?.reportSync) {
    let pending=result.pending;
    try {
      const current=await getSite(env,site.id);
      if (current) pending=(await platformPending(env,[current])).get(site.id)||0;
    } catch { /* Status reporting must remain independent of a successful publication. */ }
    const caution=result.suggestions.some(text=>/沒辦法自動改|取消了同意公開/.test(text));
    const state=result.error ? "failed" : caution ? "review" : result.published===2 ? "withdrawn" :
      result.published===1 ? "published" : pending ? "review" : "checked";
    await reportSiteResult(env,site.id,source,state,result.counts,pending,email);
  }
  return result;
}

async function applyPlatformSync(env, siteOrId, { source = "manual", actor = SYNC_ACTOR, now = Date.now(), lease } = {}) {
  let site = typeof siteOrId === "string" ? await getSite(env, siteOrId) : siteOrId;
  if (!site) throw new RepoError(404, "找不到這個網站。");
  const email = await linked(env, site);
  let data;
  try {
    data = await fetchSiteData(env, email);
  } catch (e) {
    const previous = await readState(env, site.id);
    await setSetting(env, "platform-state:" + site.id, JSON.stringify({ ...previous, checkedAt: now, ok: false }), SYNC_ACTOR, now);
    await record(env, site.id, { source, actor, error: e.message }, now);
    throw e;
  }
  if (!data) {
    await record(env, site.id, { source, actor, error: notFound(email) }, now);
    await setSetting(env, "platform-state:" + site.id, JSON.stringify({ checkedAt: now, ok: false }), SYNC_ACTOR, now);
    return { counts: { added: 0, updated: 0, removed: 0 }, changes: [], suggestions: [], commit: null, published: 0, pending: 0, error: notFound(email) };
  }
  await lease.check();
  site = await getSite(env, site.id);
  if (!site.draft_commit) throw new RepoError(400, "這個網站還沒有任何內容。");
  // Hourly, with the platform's data the same as at the last complete run:
  // nothing to add, update or remove, so the pages are not even read.
  const dataSig = sig({ ...data, generated_at: null });
  const prev = await readState(env, site.id);
  if (source === "hourly" && prev.applied === dataSig && prev.draft===site.draft_commit && prev.live===site.published_commit) {
    await setSetting(env, "platform-state:" + site.id, JSON.stringify({ ...prev, checkedAt: now, ok: true, teacher: data.teacher.name }), SYNC_ACTOR, now);
    return { counts: { added: 0, updated: 0, removed: 0 }, changes: [], suggestions: [], commit: null, published: 0, pending: 0, error: null };
  }
  await import("./dom.js");
  if (await platformEmailOf(env,site.id)!==email) throw new RepoError(409,"研究平台對應已變更，請重新同步。");
  const {map:oldMap,protectedRecords}=await reconciliation(env,site.id,data,true,now);
  const { tree } = await resolveRef(env, site, "draft");
  const texts = await readTexts(env, tree);
  const plan = planSync({ texts, data, map: oldMap, mode: source === "manual" ? "manual" : "hourly" });
  const files = Object.entries(plan.texts).map(([path, text]) => ({ path, bytes: utf8(text) }));
  const wasClean = site.draft_commit === site.published_commit;
  let commit = null;
  let published = 0;
  let error = null;
  if (files.length) {
    try {
      const saved = await commitChanges(env, site.id, {
        files,
        base: Object.fromEntries(files.map((f) => [f.path, tree.get(f.path)?.hash ?? null])),
        author: SYNC_ACTOR,
        message: messageFor(plan.counts),
        expectedDraft: site.draft_commit,
        platformSync: { lease, map: JSON.stringify(plan.map) },
        now,
      });
      if (!saved.noop) commit = saved.commit;
    } catch (e) {
      if (!(e instanceof RepoError) || e.status !== 409) throw e;
      error = "有人剛好同時保存了同一頁，這次沒有同步" + (source === "hourly" ? "；下一個小時會再試。" : "，請再按一次。");
    }
  }
  // The sheets.js rule: published at once only when nothing else was waiting.
  if (commit && source === "hourly" && wasClean && commit.parent_id === site.published_commit) {
    await publish(env, site.id, commit.id, { actor: SYNC_ACTOR, now, expected: {draft:commit.id, published:site.published_commit} });
    published = 1;
  }

  // Privacy: people who are no longer shared leave the public site now, whatever else waits.
  if (protectedRecords && published !== 1) {
    const fresh = await getSite(env, site.id);
    if (fresh.published_commit) {
      const live = (await resolveRef(env, fresh, "published")).tree;
      const out = planSync({ texts: await readTexts(env, live), data, map: oldMap, mode: "removals" });
      const liveFiles = Object.entries(out.texts).map(([path, text]) => ({ path, bytes: utf8(text) }));
      if (liveFiles.length) {
        const side = await sideCommit(env, site.id, fresh.published_commit, {
          files: liveFiles,
          author: SYNC_ACTOR,
          message: "研究平台同步：只移除已停止公開的成員與成果",
          now,
        });
        if (side) {
          await publish(env, site.id, side.id, { actor: SYNC_ACTOR, now, expected: {draft:fresh.draft_commit, published:fresh.published_commit} });
          // Earlier runs' changes still wait for 發布 just as before.
          await env.DB.prepare("UPDATE platform_syncs SET base_published = ? WHERE site_id = ? AND base_published IS ?").bind(side.id, site.id, fresh.published_commit).run();
          published = 2;
        }
      }
    }
  }

  if (!error) {
    if (!commit) await lease.set("platform-map:" + site.id, JSON.stringify(plan.map), now);
    await saveTeacher(env, site.id, data.teacher, now);
  }
  // Suggestions are logged when they are new, not every hour they stay the same.
  const noted = plan.suggestions.length ? sig(plan.suggestions) : null;
  // `applied`: this data is fully on the site (the hourly run may skip it next time).
  const applied = !error && !plan.suggestions.some((x) => /沒辦法自動改/.test(x)) ? dataSig : null;
  const after = await getSite(env, site.id);
  const verified = after.draft_commit === (commit?.id || site.draft_commit);
  await setSetting(env, "platform-state:" + site.id, JSON.stringify({ checkedAt: now, ok: !error, teacher: data.teacher.name, noted, applied:verified ? applied : null,
    draft:after.draft_commit,live:after.published_commit }), SYNC_ACTOR, now);
  const pending = commit && published !== 1 && after.draft_commit !== after.published_commit ? (published === 2 ? plan.counts.added + plan.counts.updated : sum(plan.counts)) : 0;
  if (source === "manual" || commit || error || published || (noted && noted !== prev.noted))
    await record(env, site.id, { source, actor, counts: plan.counts, commit: commit?.id, published, pending, basePublished: after.published_commit, detail: { changes: plan.changes.slice(0, 80), suggestions: plan.suggestions }, error }, now);
  if (commit) await logEvent(env, site.id, "platform_sync", commit.id, actor, messageFor(plan.counts) + (published === 1 ? "（已發布）" : published === 2 ? "（成員移除已發布）" : ""), now);
  return { counts: plan.counts, changes: plan.changes, suggestions: plan.suggestions, commit: commit?.id ?? null, published, pending, error };
}

// The hourly job: every linked site.
export async function syncAllPlatform(env, now = Date.now()) {
  if (!platformAvailable(env)) return [];
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'platform:%'").all();
  const out = [];
  for (const row of results) {
    const siteId = row.key.slice("platform:".length);
    if (!row.value) continue;
    const site = await getSite(env, siteId);
    if (!site?.draft_commit) continue;
    try {
      const r = await runSync(env, site, { source: "hourly", now });
      out.push({ site: site.slug, ...r.counts, published: r.published, error: r.error });
    } catch (e) {
      out.push({ site: site.slug, error: String(e.message || e) });
    }
  }
  return out;
}

/* ---------------------------------------------------------------- views */
const rowView = (r) => {
  let detail = null;
  try {
    detail = JSON.parse(r.detail || "null");
  } catch {
    detail = null;
  }
  return { at: r.created_at, source: r.source, actor: r.actor, added: r.added, updated: r.updated, removed: r.removed, commit: r.commit_id, published: r.published, error: r.error, changes: detail?.changes || [], suggestions: detail?.suggestions || [] };
};

// What 發布 would put live from the platform: changes of runs since the last publish.
export async function platformPending(env, sites) {
  const ids = sites.map((s) => s.id);
  if (!ids.length) return new Map();
  const { results } = await env.DB.prepare(
    `SELECT site_id, base_published, SUM(pending) AS n FROM platform_syncs WHERE pending > 0 AND site_id IN (${ids.map(() => "?").join(", ")}) GROUP BY site_id, base_published`,
  )
    .bind(...ids)
    .all();
  const out = new Map();
  for (const s of sites) {
    if (!s.draft_commit || s.draft_commit === s.published_commit) continue;
    const n = results.filter((r) => r.site_id === s.id && r.base_published === s.published_commit).reduce((a, r) => a + r.n, 0);
    if (n) out.set(s.id, n);
  }
  return out;
}

// For the editor (any member of the site): is it linked, the last runs, what waits.
export async function platformView(env, site, limit = 20) {
  const available = platformAvailable(env);
  const email = await platformEmailOf(env, site.id);
  if (!available || !email) return { available, linked: false };
  const state = await readState(env, site.id);
  const { results } = await env.DB.prepare("SELECT * FROM platform_syncs WHERE site_id = ? ORDER BY created_at DESC, id DESC LIMIT ?").bind(site.id, limit).all();
  return { available, linked: true, email, teacher: state.teacher || null, checkedAt: state.checkedAt || null, pending: (await platformPending(env, [site])).get(site.id) || 0, log: results.map(rowView) };
}

// For the administrator: every site and the platform teacher it belongs to.
export async function platformAdminView(env) {
  const available = platformAvailable(env);
  const { results: sites } = await env.DB.prepare("SELECT id, slug, name FROM sites ORDER BY name").all();
  const { results: rows } = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'platform:%' OR key LIKE 'platform-state:%'").all();
  const value = new Map(rows.map((r) => [r.key, r.value]));
  return {
    available,
    sso: !!(String(env.ACCESS_TEAM_DOMAIN || "").trim() && String(env.SSO_ACCESS_AUD || "").trim()),
    sites: sites.map((s) => {
      let state = {};
      try {
        state = JSON.parse(value.get("platform-state:" + s.id) || "{}") || {};
      } catch {
        state = {};
      }
      return { id: s.id, slug: s.slug, name: s.name, email: value.get("platform:" + s.id) || "", checkedAt: state.checkedAt || null, ok: state.ok ?? null, teacher: state.teacher || null };
    }),
  };
}

/* ------------------------------------------------------------------ SSO */
// `next` after signing in: a path on this host only ("/", "/?edit=x"), never another site.
export function safeNext(raw) {
  const s = String(raw ?? "");
  if (!s || s.length > 500 || !s.startsWith("/") || s.startsWith("//") || /[\\\u0000-\u001f]/.test(s)) return "/";
  try {
    const u = new URL(s, "https://studio.invalid");
    return u.origin === "https://studio.invalid" ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const page = (status, title, body) =>
  new Response(
    `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>` +
      `<style>body{font-family:system-ui,"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;background:#f5f6f7;color:#1b1d1f;margin:0;padding:48px 16px;line-height:1.7}main{max-width:560px;margin:0 auto;background:#fff;border:1px solid #d5d9dd;border-radius:8px;padding:28px}h1{font-size:1.3rem;margin:0 0 12px}a{color:#24589e}</style></head>` +
      `<body><main><h1>${esc(title)}</h1>${body}</main></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
  );

// Who may sign in this way: someone LabSite already knows (an administrator,
// a member of a site, or a teacher invited to build one).
async function knownPerson(env, email, now) {
  if (isAdmin(env, email)) return true;
  if ((await membershipsOf(env, email)).length) return true;
  return !!(await buildState(env, email, now));
}

// GET /sso[?next=/path]: Cloudflare Access protects only this path, with the
// same Access team as the platform, so a teacher signed in there passes
// silently. The Access token is verified here (never a plain email header);
// fails closed when ACCESS_TEAM_DOMAIN / SSO_ACCESS_AUD are not set.
export async function ssoResponse(request, env, fetchImpl = fetch, now = Date.now()) {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const team = String(env.ACCESS_TEAM_DOMAIN || "").trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const aud = String(env.SSO_ACCESS_AUD || "").trim();
  if (!team || !aud) return page(503, "還不能用研究平台登入", `<p>LabSite 還沒有設定研究平台的登入（Cloudflare Access）。請用 Email 和密碼，或管理者給的登入連結登入。</p><p><a href="/">前往 LabSite 登入頁</a></p>`);
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || readCookie(request, "CF_Authorization");
  let email;
  try {
    email = String((await verifyAccessJwt(token, { team, aud, now, fetchImpl })).email).trim().toLowerCase();
  } catch {
    return page(401, "沒有通過研究平台的登入", `<p>沒有收到有效的研究平台登入資訊。請先登入研究平台，再從研究平台的「研究室網站」進來；或用 Email 和密碼登入 LabSite。</p><p><a href="/">前往 LabSite 登入頁</a></p>`);
  }
  if (!(await knownPerson(env, email, now)))
    return page(403, "還沒有 LabSite 網站的權限", `<p>這個 email（${esc(email)}）還沒有 LabSite 網站的權限，請管理者在 LabSite 加入你。</p>`);
  const { session } = await createSession(env, email, "sso", now);
  return new Response(null, {
    status: 302,
    headers: {
      Location: next,
      "Set-Cookie": sessionCookie(session, { maxAge: Math.floor(SESSION_TTL / 1000), secure: url.protocol === "https:" }),
      "Cache-Control": "no-store",
    },
  });
}
