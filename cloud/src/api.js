// Editor host: the LabSite editor (static assets) plus /api/*, all behind
// Cloudflare Access. Bindings: DB (D1), BLOBS (R2), ASSETS (editor build).
import { Hono } from "hono";
import { currentUser } from "./auth.js";
import {
  COOKIE,
  SESSION_TTL,
  DEVICE_LINK_TTL,
  RESET_WINDOW,
  createInvite,
  redeemInvite,
  openInvites,
  revokeInvite,
  revokeInvitesFor,
  endSession,
  sessionCookie,
  readCookie,
  passwordLogin,
  passwordProblem,
  setPassword,
  hasPassword,
  checkPassword,
  sessionInfo,
} from "./sessions.js";
import { fromBase64, enc } from "./bytes.js";
import { contentType } from "./mime.js";
import { zip, zipStream } from "./zip.js";
import { runMaintenance } from "./maintenance.js";
import { fetchRepoFiles, backupToGitHub, backupAll, backupState, parseRepo, githubToken, testGithubToken, backupAdminView, saveGithubToken } from "./github.js";
import { moveSitesOffSheets } from "./sheets.js";
import { applyPatches } from "./patches.js";
import { lookupReference, lookupOrcid, searchByTitle } from "./lookup.js";
import { parseOrcid } from "../../src/site/bibImport.js";
import { checkLinks } from "./links.js";
import { intakeStatus, confirmIntake } from "./intake-review.js";
import { requireVersion, saveReleaseSetting, expectedVersion } from "./repo.js";
import { setSchedule, cancelSchedule, runSchedules } from "./schedule.js";
import { templateFiles, personalize, applySkin } from "./templates.js";
import { buildWizardSite } from "../../src/site/wizard.js";
import { cleanProfile } from "../../src/site/labProfile.js";
import { labProfile, labText } from "./lab.js";
import { remoteEdit, remoteUndo, remotePublish } from "./remote.js";
import { createRemote } from "./entry.js";
import { legalPage, operatorOf, saveOperator } from "./legal.js";
import { enc as utf8enc, dec as utf8dec } from "./bytes.js";
import { adminOverview } from "./overview.js";
import { crawlSite } from "./webText.js";
import { grantBuild, buildState, useBuildAi, finishBuild, cancelBuild, buildInvites } from "./build.js";
import { recordError, recentErrors, clearErrors } from "./errlog.js";
import { AiRelay, viaRelay, relayWhere } from "./relay.js";
import { aiProfileImport, aiFindTeacher, aiThemes, aiAssist, aiDescribePhoto, aiQuickNews, aiSitePlan, aiHealth, aiUsage, aiConfig, aiEnabledFor, aiAdminView, saveAiSettings, removeAiKey, testAiKey, usableModels, aiMonthUsage, aiMonthBySite, pointsLeft } from "./ai.js";
import { saveProviderKey, listProviderModels, providerKeys } from "./providers.js";
import { aiSocialPost, aiReportSummary } from "./aiExtras.js";
import { papersView, checkPapers, dismissPapers, checkAllPapers } from "./papers.js";
import { platformAvailable, platformAdminView, setPlatformEmail, testPlatform, previewSync, runSync, platformView, platformPending, syncAllPlatform, ssoResponse } from "./platform.js";
import { visitorSettings, cleanForm, saveForm, saveAsk, formEntries, markEntry, deleteEntry, unreadForms, purgeForms, askedQuestions } from "./visitors.js";
import { modelName } from "../../src/site/aiModels.js";
import { FEATURE_POINTS, assistPoints } from "../../src/site/aiPoints.js";
import { planRecords, resolvePlan, sitePlan, setPlan, joinPlan } from "./plans.js";
import { FEATURES, PLANS, hasFeature, planWith } from "../../src/site/plans.js";
import {
  RepoError,
  isAdmin,
  sitesFor,
  getSite,
  resolveRef,
  blobStream,
  verifiedFiles,
  commitChanges,
  restoreCommit,
  publish,
  undoPublication,
  history,
  createSite,
  addMember,
  removeMember,
  membersOf,
  membershipsOf,
  loadTree,
  getCommit,
  diffTrees,
  cleanPath,
  logEvent,
  getSettings,
  setSetting,
  roleOf,
  setMemberRole,
  ROLES,
} from "./repo.js";

export const publicUrl = (env, slug) =>
  env.SITE_URL_TEMPLATE ? env.SITE_URL_TEMPLATE.replace("{slug}", slug) : null;

// A site's plan for the editor: limits, what is used this month, its own address.
export const planView = (plan, monthUsed = 0) => ({
  id: plan.id,
  name: plan.name,
  until: plan.until,
  expired: plan.expired,
  was: plan.was ? PLANS[plan.was].name : null,
  monthly: plan.monthlyPoints == null ? null : { used: monthUsed, limit: plan.monthlyPoints },
  members: plan.members,
  sites: plan.sites,
  sitesUsed: plan.group.length,
  maxTier: plan.maxTier,
  features: plan.features,
  badge: plan.badge,
  domain: plan.domain,
  host: plan.host,
  child: plan.child,
});
const withPlan = (view, plan, monthUsed) => ({ ...view, ...(plan.host ? { url: `https://${plan.host}/` } : {}), plan: planView(plan, monthUsed) });

export const siteView = (env, s) => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  draft: s.draft_commit,
  published: s.published_commit,
  unpublished: !!s.draft_commit && s.draft_commit !== s.published_commit,
  url: publicUrl(env, s.slug),
  github: s.github_repo,
  backup: { status: backupState(env,s), error: s.backup_error, at: s.backup_at },
});

// Applies the wizard's choices to template files (bytes ↔ text for the text ones).
const TEXT_FILE = /\.(html?|js|css|json|svg|txt|xml|md)$/i;
function wizardFiles(files, wizard) {
  const meta = files.find((f) => f.path === "labsite/template.json");
  let template = {};
  try {
    template = meta ? JSON.parse(utf8dec.decode(meta.bytes)) : {};
  } catch {
    template = {};
  }
  const texts = new Map(files.filter((f) => TEXT_FILE.test(f.path)).map((f) => [f.path, utf8dec.decode(f.bytes)]));
  const out = buildWizardSite(texts, template, wizard);
  return files.filter((f) => !TEXT_FILE.test(f.path) || out.has(f.path)).map((f) => (out.has(f.path) && out.get(f.path) !== texts.get(f.path) ? { ...f, bytes: utf8enc.encode(out.get(f.path)) } : f));
}

// An editor that has not written its presence row for this long has left.
const PRESENCE_TTL = 90 * 1000;

const commitView = (c, site) =>
  c && {
    id: c.id,
    short: c.id.slice(0, 7),
    tree: c.tree_id,
    parent: c.parent_id,
    author: c.author,
    message: c.message,
    changed: c.changed,
    at: c.created_at,
    auto: c.auto_since != null,
    published: site ? c.id === site.published_commit : undefined,
    draft: site ? c.id === site.draft_commit : undefined,
  };

const MAX_MESSAGE = 200;
const message = (m, fallback) => String(m || fallback).replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE);

// Runs `p` after the response when the platform allows it (Workers), inline otherwise (tests).
function later(c, p) {
  try {
    c.executionCtx.waitUntil(p);
  } catch {
    return p;
  }
}

// 最近的錯誤: every 5xx is kept for the admin (who, where it ran, what the AI service said).
// An unexpected error's own message can quote what someone typed: keep only its kind and where it was thrown.
async function keepFailure(c, err) {
  const known = err instanceof RepoError;
  const status = known ? err.status : 500;
  if (status < 500) return { status, error: err.message };
  const where = known ? "" : String(err?.stack || "").split("\n").filter((l) => /^\s*at /.test(l)).slice(0, 3).map((l) => l.trim()).join(" ");
  const message = known ? err.message : "伺服器發生錯誤";
  const detail = known ? err.detail : `${err?.name || "Error"} ${where}`.trim();
  const cf = c.req.raw.cf || {};
  const entry = { status, method: c.req.method, path: new URL(c.req.url).pathname, message, detail, colo: cf.colo, country: cf.country, user: c.get("user")?.email };
  console.error("api", status, entry.method, entry.path, "colo=" + (cf.colo || "?"), message, detail || "");
  const job = recordError(c.env, entry);
  try {
    c.executionCtx.waitUntil(job);
  } catch {
    await job; // no execution context (tests, the dev server)
  }
  return { status, error: known ? err.message : "伺服器暫時無法完成操作。請保留編輯內容，重新整理後核對最新版本。" };
}

export function createApp({ fetchImpl = (...a) => fetch(...a) } = {}) {
  const app = new Hono();

  app.onError(async (err, c) => {
    const failure = await keepFailure(c, err);
    return c.json(err instanceof RepoError ? { error: err.message, ...err.extra } : { error: failure.error }, failure.status);
  });

  // Where things run, for the check after a deploy: the data centre this
  // request reached, and where requests to the AI services leave from (relay.js).
  // No login: it says nothing about any site or person. Answered at most once a minute.
  let whereCache = { at: 0, relay: null };
  app.get("/api/where", async (c) => {
    if (Date.now() - whereCache.at > 60_000) whereCache = { at: Date.now(), relay: await relayWhere(c.env) };
    return c.json({ edge: c.req.raw.cf?.colo || null, relay: whereCache.relay });
  });

  // 隱私權政策、服務條款、退款說明 (legal.js): public pages, no sign-in.
  app.get("/legal/:doc", async (c) => {
    const html = legalPage(c.req.param("doc"), await operatorOf(c.env));
    if (!html) return c.text("找不到這份文件。", 404);
    return c.html(html, 200, { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" });
  });

  /* ---------------------------------------------------------- auth */
  app.use("/api/*", async (c, next) => {
    // Changes must come from the editor page itself: a browser always sends
    // Origin on POST/DELETE, and a site preview (sandboxed, "null") or any
    // other website sends something else.
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const origin = c.req.header("Origin");
      if (origin && origin !== new URL(c.req.url).origin)
        return c.json({ error: "拒絕來自其他網頁的修改請求。" }, 403);
    }
    c.header("Cache-Control", "no-store");
    await next();
  });

  // The one route that works signed out: trade a one-time invite link for a session.
  app.post("/api/login", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const r = await redeemInvite(c.env, body.invite);
    if (!r)
      return c.json(
        { error: "這個登入連結無效、已經用過或已過期。如果你在別的電腦或手機已經登入，請在那裡按右上角「其他裝置登入」產生新的連結；否則請向管理者索取。" },
        401,
      );
    const secure = new URL(c.req.url).protocol === "https:";
    c.header("Set-Cookie", sessionCookie(r.session, { maxAge: Math.floor(SESSION_TTL / 1000), secure }));
    return c.json({ email: r.email });
  });

  // Email + password, for people who set a password after their first link.
  app.post("/api/login/password", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const r = await passwordLogin(c.env, body.email, body.password);
    if (r.locked)
      return c.json({ error: "密碼錯太多次，這個帳號暫停 15 分鐘。忘記密碼的話，請管理者傳一條登入連結，登入後可以重設。" }, 429);
    if (!r.ok) return c.json({ error: "Email 或密碼不正確。還沒設定過密碼的話，請先用管理者傳的登入連結登入。" }, 401);
    const secure = new URL(c.req.url).protocol === "https:";
    c.header("Set-Cookie", sessionCookie(r.session, { maxAge: Math.floor(SESSION_TTL / 1000), secure }));
    return c.json({ email: r.email });
  });

  app.use("/api/*", async (c, next) => {
    const user = await currentUser(c.req.raw, c.env, fetchImpl);
    if (!user) return c.json({ error: "請先登入。" }, 401);
    // A session used today keeps going for another 90 days: refresh the cookie too.
    if (user.renewedSession) {
      const secure = new URL(c.req.url).protocol === "https:";
      c.header("Set-Cookie", sessionCookie(user.renewedSession, { maxAge: Math.floor(SESSION_TTL / 1000), secure }));
      delete user.renewedSession;
    }
    user.admin = isAdmin(c.env, user.email);
    c.set("user", user);
    c.header("Cache-Control", "no-store");
    await next();
  });

  const requireAdmin = async (c, next) => {
    if (!c.get("user").admin) return c.json({ error: "只有管理者可以做這件事。" }, 403);
    await next();
  };

  const siteAccess = async (c, next) => {
    const site = await getSite(c.env, c.req.param("id"));
    if (!site) return c.json({ error: "找不到這個網站。" }, 404);
    const role = await roleOf(c.env, site, c.get("user").email);
    if (!role) return c.json({ error: "你沒有這個網站的編輯權限。" }, 403);
    c.set("site", site);
    c.set("role", role);
    await next();
  };
  app.use("/api/sites/:id", siteAccess);
  app.use("/api/sites/:id/*", siteAccess);

  /* --------------------------------------------------------- 方案 */
  // The plan of the site this request is about (read once per request).
  const planFor = async (c) => {
    if (!c.get("plan")) c.set("plan", await sitePlan(c.env, c.get("site").id));
    return c.get("plan");
  };
  const needFeature = (feature) => async (c, next) => {
    const plan = await planFor(c);
    if (!hasFeature(plan, feature))
      throw new RepoError(403, `「${FEATURES[feature]}」是 ${planWith(feature)} 方案的功能，這個網站目前是${plan.name}。`, { upgrade: feature });
    await next();
  };
  // → { root, left } when this teacher has a Max site with room for another site.
  const slotFor = (sites, records) => {
    for (const s of sites) {
      if (s.role === "contributor") continue;
      const plan = resolvePlan(records, s.id);
      if (plan.sites > 1 && plan.group.length < plan.sites) return { root: plan.root, left: plan.sites - plan.group.length };
    }
    return null;
  };
  const slotOf = async (c) => {
    const user = c.get("user");
    if (user.admin) return null;
    return slotFor(await sitesFor(c.env, user.email), await planRecords(c.env));
  };

  // The admin sets a site's plan, its end date and its own domain.
  app.put("/api/admin/sites/:id/plan", requireAdmin, async (c) => {
    const site = await getSite(c.env, c.req.param("id"));
    if (!site) return c.json({ error: "找不到這個網站。" }, 404);
    const body = await c.req.json().catch(() => ({}));
    const plan = await setPlan(c.env, site.id, { plan: body.plan, until: body.until, domain: body.domain }, c.get("user").email);
    await logEvent(c.env, site.id, "plan", null, c.get("user").email, `${plan.name}${plan.until ? "，到 " + new Date(plan.until + 8 * 3600 * 1000).toISOString().slice(0, 10) : ""}${plan.host ? "，網域 " + plan.host : ""}`);
    return c.json({ plan: planView(plan, await aiMonthUsage(c.env, plan.group)) });
  });

  /* ------------------------------------------------------------ me */
  app.get("/api/me", async (c) => {
    const user = c.get("user");
    const sites = await sitesFor(c.env, user.email);
    const ai = await aiConfig(c.env);
    const records = await planRecords(c.env);
    const plans = new Map(sites.map((s) => [s.id, resolvePlan(records, s.id)]));
    const month = sites.length ? await aiMonthBySite(c.env) : new Map();
    const unread = sites.length ? await unreadForms(c.env) : new Map();
    const monthOf = (plan) => plan.group.reduce((n, id) => n + (month.get(id) || 0), 0);
    return c.json({
      email: user.email,
      admin: user.admin,
      via: user.via,
      hasPassword: user.via === "session" ? await hasPassword(c.env, user.email) : false,
      // 邀請老師自己建立網站: the wizard is open to this teacher until they build one.
      build: user.admin ? null : await buildState(c.env, user.email),
      ai: !!ai.key,
      aiModels: usableModels(ai),
      aiOff: sites.filter((s) => ai.off.has(s.id)).map((s) => s.id),
      // A teacher of a Max site with room left may build another site with the wizard.
      canCreate: user.admin ? null : slotFor(sites, records),
      sites: await (async () => {
        const keys = sites.flatMap((s) => ["review:" + s.id, "schedule:" + s.id, "health:" + s.id, "papers:" + s.id, "platform:" + s.id]);
        const extra = keys.length ? await getSettings(c.env, keys) : {};
        // 研究平台同步: linked sites, and how many platform updates wait for 發布.
        const platformOn = platformAvailable(c.env);
        const platformWaiting = platformOn ? await platformPending(c.env, sites.filter((s) => extra["platform:" + s.id])) : new Map();
        return sites.map((s) => ({
          ...withPlan(siteView(c.env, s), plans.get(s.id), monthOf(plans.get(s.id))),
          // The models this site's plan includes (AI 助手).
          aiModels: usableModels(ai, plans.get(s.id).maxTier),
          role: ROLES.includes(s.role) ? s.role : "editor",
          review: JSON.parse(extra["review:" + s.id] || "null"),
          schedule: JSON.parse(extra["schedule:" + s.id] || "null"),
          health: JSON.parse(extra["health:" + s.id] || "null"),
          // 招生報名表: entries a teacher has not read yet (teachers only).
          inbox: s.role === "contributor" ? 0 : unread.get(s.id) || 0,
          // 新論文自動上架: papers on ORCID that are not on the site yet.
          papers: plans.get(s.id).features.includes("papers") ? (JSON.parse(extra["papers:" + s.id] || "null")?.items || []).length : 0,
          platform: platformOn && extra["platform:" + s.id] ? { pending: platformWaiting.get(s.id) || 0 } : null,
        }));
      })(),
    });
  });

  // DOI / PMID → reference metadata for 新增論文 (any signed-in editor).
  app.get("/api/lookup/reference", async (c) => c.json(await lookupReference(c.req.query("q"), fetchImpl)));
  app.get("/api/lookup/orcid", async (c) => c.json(await lookupOrcid(c.req.query("id"), fetchImpl)));
  app.get("/api/lookup/search", async (c) => c.json({ results: await searchByTitle(c.req.query("title"), c.req.query("year"), fetchImpl) }));

  app.post("/api/logout", async (c) => {
    await endSession(c.env, readCookie(c.req.raw, COOKIE));
    const secure = new URL(c.req.url).protocol === "https:";
    c.header("Set-Cookie", sessionCookie("", { maxAge: 0, secure }));
    return c.json({ via: c.get("user").via });
  });

  app.post("/api/invites", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RepoError(400, "Email 格式不正確：" + (body.email || ""));
    const { token, expiresAt } = await createInvite(c.env, email, c.get("user").email);
    const url = new URL(c.req.url).origin + "/?invite=" + token;
    return c.json({ email, url, expiresAt });
  });
  // 還沒用過的登入連結, and 撤銷: a link sent to the wrong person, or no longer needed.
  app.get("/api/admin/invites", requireAdmin, async (c) => c.json({ invites: await openInvites(c.env) }));
  app.delete("/api/admin/invites/:id", requireAdmin, async (c) => {
    if (!(await revokeInvite(c.env, c.req.param("id")))) throw new RepoError(404, "這條連結已經用過、過期或撤銷了。");
    return c.json({ invites: await openInvites(c.env) });
  });

  // 邀請老師自己建立網站: a sign-in link plus the right to build one site with the wizard.
  app.post("/api/admin/build-invites", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const grant = await grantBuild(c.env, body.email, c.get("user").email);
    const { token, expiresAt } = await createInvite(c.env, grant.email, c.get("user").email);
    return c.json({ email: grant.email, url: new URL(c.req.url).origin + "/?invite=" + token, expiresAt, buildUntil: grant.expiresAt }, 201);
  });
  app.get("/api/admin/build-invites", requireAdmin, async (c) => c.json({ invites: await buildInvites(c.env) }));
  app.delete("/api/admin/build-invites/:email", requireAdmin, async (c) => {
    const email = decodeURIComponent(c.req.param("email"));
    await cancelBuild(c.env, email);
    // The link that went with the invitation: if it was never opened, it goes too.
    await revokeInvitesFor(c.env, email);
    return c.json({ invites: await buildInvites(c.env) });
  });

  // Set or change your password. Changing needs the current one, except right
  // after signing in with a link (that is how a forgotten password is reset).
  app.post("/api/password", async (c) => {
    const user = c.get("user");
    if (user.via !== "session") throw new RepoError(400, "這個網站用 Cloudflare Access 登入，不需要設定密碼。");
    const body = await c.req.json().catch(() => ({}));
    const problem = passwordProblem(body.password);
    if (problem) throw new RepoError(400, problem);
    if (await hasPassword(c.env, user.email)) {
      const info = await sessionInfo(c.env, readCookie(c.req.raw, COOKIE));
      const fromLink = info && ["invite", "device"].includes(info.via) && Date.now() - info.created_at < RESET_WINDOW;
      if (!fromLink) {
        const r = await checkPassword(c.env, user.email, body.current);
        if (r.locked) throw new RepoError(429, "目前的密碼錯太多次，請 15 分鐘後再試。");
        if (!r.ok) throw new RepoError(400, "目前的密碼不正確。忘記的話，請用登入連結登入後再重設。");
      }
    }
    await setPassword(c.env, user.email, body.password);
    return c.json({ ok: true });
  });

  // Sign in on another device: a 15-minute one-time link for yourself.
  app.post("/api/invites/self", async (c) => {
    const user = c.get("user");
    if (user.via === "access") throw new RepoError(400, "這個網站用 Cloudflare Access 登入，請在新裝置直接用 Email 登入。");
    const { token, expiresAt } = await createInvite(c.env, user.email, user.email, Date.now(), DEVICE_LINK_TTL);
    return c.json({ email: user.email, url: new URL(c.req.url).origin + "/?invite=" + token, expiresAt });
  });

  // 總覽: every site's state, the people, recent activity (admins only).
  app.get("/api/admin/overview", requireAdmin, async (c) => c.json(await adminOverview(c.env, siteView)));

  // AI 助手設定. The key goes in and never comes back out: every reply
  // carries only its last four characters.
  // 營運者資訊: who runs the platform, shown on the three /legal pages.
  app.get("/api/admin/operator", requireAdmin, async (c) => c.json({ operator: await operatorOf(c.env) }));
  app.put("/api/admin/operator", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json({ operator: await saveOperator(c.env, body, c.get("user").email) });
  });

  app.get("/api/admin/errors", requireAdmin, async (c) => c.json({ errors: await recentErrors(c.env) }));
  app.delete("/api/admin/errors", requireAdmin, async (c) => {
    await clearErrors(c.env);
    return c.json({ errors: [] });
  });
  app.get("/api/admin/ai", requireAdmin, async (c) => c.json(await aiAdminView(c.env)));
  app.put("/api/admin/ai", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (body.key !== undefined && c.env.ANTHROPIC_API_KEY)
      throw new RepoError(409, "金鑰目前由 Cloudflare 的 ANTHROPIC_API_KEY 設定提供，請到 Cloudflare 更換。");
    await saveAiSettings(c.env, { key: body.key, dailyLimit: body.dailyLimit, off: body.off, models: body.models }, c.get("user").email);
    return c.json(await aiAdminView(c.env));
  });
  app.delete("/api/admin/ai", requireAdmin, async (c) => {
    if (c.env.ANTHROPIC_API_KEY) throw new RepoError(409, "金鑰目前由 Cloudflare 的 ANTHROPIC_API_KEY 設定提供，請到 Cloudflare 移除。");
    await removeAiKey(c.env);
    return c.json(await aiAdminView(c.env));
  });
  // GitHub 備份: same pattern as the AI key (write-only, last 4 only).
  app.get("/api/admin/backup", requireAdmin, async (c) => c.json(await backupAdminView(c.env)));
  app.put("/api/admin/backup", requireAdmin, async (c) => {
    if (c.env.GITHUB_BACKUP_TOKEN) throw new RepoError(409, "權杖目前由 Cloudflare 的 GITHUB_BACKUP_TOKEN 設定提供，請到 Cloudflare 更換。");
    const body = await c.req.json().catch(() => ({}));
    await saveGithubToken(c.env, body.token, c.get("user").email);
    return c.json(await backupAdminView(c.env));
  });
  app.delete("/api/admin/backup", requireAdmin, async (c) => {
    if (c.env.GITHUB_BACKUP_TOKEN) throw new RepoError(409, "權杖目前由 Cloudflare 的 GITHUB_BACKUP_TOKEN 設定提供，請到 Cloudflare 移除。");
    await saveGithubToken(c.env, null);
    return c.json(await backupAdminView(c.env));
  });
  app.post("/api/admin/backup/test", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await testGithubToken(c.env, body.token, fetchImpl));
  });
  app.post("/api/admin/backup/run", requireAdmin, async (c) => {
    const done = await backupAll(c.env, fetchImpl,{verify:true});
    return c.json({ done, view: await backupAdminView(c.env) });
  });

  // OpenAI / Google keys for the AI 助手: checked by listing the models, stored write-only.
  const PROVIDER_ENV = { openai: "OPENAI_API_KEY", google: "GEMINI_API_KEY" };
  // 研究平台 (platform.js): which platform teacher each site belongs to.
  app.get("/api/admin/platform", requireAdmin, async (c) => c.json(await platformAdminView(c.env)));
  app.put("/api/admin/platform/sites/:id", requireAdmin, async (c) => {
    const site = await getSite(c.env, c.req.param("id"));
    if (!site) return c.json({ error: "找不到這個網站。" }, 404);
    const body = await c.req.json().catch(() => ({}));
    await setPlatformEmail(c.env, site.id, body?.email, c.get("user").email, Date.now(), body?.previous);
    return c.json(await platformAdminView(c.env));
  });
  app.post("/api/admin/platform/test", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await testPlatform(c.env, body.email));
  });

  app.put("/api/admin/ai/providers/:p", requireAdmin, async (c) => {
    const p = c.req.param("p");
    if (!PROVIDER_ENV[p]) throw new RepoError(404, "不認得這個 AI 公司。");
    if (c.env[PROVIDER_ENV[p]]) throw new RepoError(409, `金鑰目前由 Cloudflare 的 ${PROVIDER_ENV[p]} 設定提供，請到 Cloudflare 更換。`);
    const body = await c.req.json().catch(() => ({}));
    const key = String(body.key || "").trim();
    await saveProviderKey(c.env, p, key, c.get("user").email, Date.now(), true);
    const models = await listProviderModels(p, key, viaRelay(c.env, fetchImpl));
    await saveProviderKey(c.env, p, key, c.get("user").email);
    return c.json({ view: await aiAdminView(c.env), models });
  });
  app.delete("/api/admin/ai/providers/:p", requireAdmin, async (c) => {
    const p = c.req.param("p");
    if (!PROVIDER_ENV[p]) throw new RepoError(404, "不認得這個 AI 公司。");
    if (c.env[PROVIDER_ENV[p]]) throw new RepoError(409, `金鑰目前由 Cloudflare 的 ${PROVIDER_ENV[p]} 設定提供，請到 Cloudflare 移除。`);
    await saveProviderKey(c.env, p, null);
    return c.json(await aiAdminView(c.env));
  });
  app.get("/api/admin/ai/providers/:p/models", requireAdmin, async (c) => {
    const p = c.req.param("p");
    if (!PROVIDER_ENV[p]) throw new RepoError(404, "不認得這個 AI 公司。");
    return c.json({ models: await listProviderModels(p, (await providerKeys(c.env))[p], viaRelay(c.env, fetchImpl)) });
  });

  app.post("/api/admin/ai/test", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await testAiKey(c.env, body.key, fetchImpl));
  });

  /* ------------------------------------------- 建立網站精靈 (AI) */
  const wizardKey = async (c) => {
    const config = await aiConfig(c.env);
    if (!config.key) throw new RepoError(503, "AI 功能尚未設定（管理者需要在「平台設定」放入 API 金鑰）。");
    return config.key;
  };
  // Admins, and teachers invited to build their own site (a few AI requests each).
  // Admins; teachers invited to build a site (their invitation's points); and
  // teachers of a Max site with room for another (that site's points).
  const wizardAccess = (kind) => async (c, next) => {
    const user = c.get("user");
    const points = FEATURE_POINTS[kind];
    if (user.admin) return next();
    if (await buildState(c.env, user.email)) {
      // Points are taken only when the AI answered: a missing key, or an AI
      // service that failed or refused, does not use up the invitation.
      await wizardKey(c);
      await useBuildAi(c.env, user.email, points, Date.now(), false);
      await next();
      if (c.res.status === 200) await useBuildAi(c.env, user.email, points, Date.now(), "settle").catch(() => {});
      return;
    }
    const slot = await slotOf(c);
    if (!slot) return c.json({ error: "只有管理者，或收到「建立網站」邀請的老師可以使用精靈。" }, 403);
    const config = await aiConfig(c.env);
    if (!config.key) throw new RepoError(503, "AI 功能尚未設定（管理者需要在「平台設定」放入 API 金鑰）。");
    const root = await getSite(c.env, slot.root);
    await pointsLeft(c.env, root, config, await sitePlan(c.env, root.id));
    await next();
    if (c.res.status === 200) await logEvent(c.env, root.id, kind, null, user.email, "建立另一個網站", undefined, points);
  };
  const plan = async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await aiSitePlan(c.env, body, fetchImpl, await wizardKey(c)));
  };
  const themes = async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json({ themes: await aiThemes(c.env, body.description, fetchImpl, await wizardKey(c)) });
  };
  app.post("/api/wizard/plan", wizardAccess("ai_plan"), plan);
  app.post("/api/wizard/themes", wizardAccess("ai_wizard_theme"), themes);
  app.post("/api/admin/wizard/plan", wizardAccess("ai_plan"), plan);
  app.post("/api/admin/wizard/themes", wizardAccess("ai_wizard_theme"), themes);

  /* --------------------------------------------------------- sites */
  app.post("/api/sites", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const user = c.get("user");
    // An invited teacher may build one site, and a teacher of a Max site its
    // further sites — from the wizard only; the new site becomes theirs.
    const builder = !user.admin && (await buildState(c.env, user.email));
    const slot = !user.admin && !builder ? await slotOf(c) : null;
    if (!user.admin && !((builder || slot) && body.template === "basic" && body.wizard))
      return c.json({ error: builder || slot ? "請用「建立網站精靈」建立網站。" : "只有管理者可以做這件事。" }, 403);
    if (body.template) {
      let files = personalize(applySkin(await templateFiles(c.env, c.req.url, body.template), body.skin), { name: body.name });
      // 建立網站精靈: the AI drafts, chosen pages, 研究室資料 and colours (wizard.js).
      if (body.wizard) files = wizardFiles(files, body.wizard);
      const site = await createSite(c.env, {
        slug: body.slug,
        name: body.name || body.slug,
        files,
        author: c.get("user").email,
        message: `從模板「${body.template}」建立網站` + (body.skin ? `（版型 ${body.skin}）` : ""),
        live: false,
        source: "template:" + body.template,
      });
      if (body.wizard?.profile) {
        const profile = cleanProfile(body.wizard.profile);
        if (Object.keys(profile).length) await setSetting(c.env, "lab:" + site.id, JSON.stringify(profile), c.get("user").email);
      }
      if (builder) {
        await addMember(c.env, site.id, user.email, user.email);
        await finishBuild(c.env, user.email, site.id);
      }
      if (slot) {
        await addMember(c.env, site.id, user.email, user.email);
        await joinPlan(c.env, site.id, slot.root, user.email);
      }
      return c.json({ site: { ...siteView(c.env, site), role: "editor" }, files: files.length }, 201);
    }
    const { owner, repo } = parseRepo(body.github);
    const { ref, files } = await fetchRepoFiles({
      owner,
      repo,
      branch: body.branch || "",
      token: await githubToken(c.env),
      fetchImpl,
    });
    const site = await createSite(c.env, {
      slug: body.slug || repo,
      name: body.name || repo,
      files,
      author: c.get("user").email,
      message: `從 GitHub 匯入 ${owner}/${repo}@${ref}`,
      githubRepo: `${owner}/${repo}`,
      githubBranch: ref,
    });
    return c.json({ site: siteView(c.env, site), files: files.length }, 201);
  });

  app.get("/api/sites/:id", async (c) => {
    const site = c.get("site");
    const out = { site: siteView(c.env, site) };
    if (c.get("user").admin) out.members = await membersOf(c.env, site.id);
    return c.json(out);
  });

  app.get("/api/sites/:id/tree", async (c) => {
    const site = c.get("site");
    const { commit, tree } = await resolveRef(c.env, site, c.req.query("ref") || "draft");
    return c.json({
      commit: commitView(commit, site),
      entries: [...tree].map(([path, e]) => ({ path, hash: e.hash, size: e.size })),
    });
  });

  app.get("/api/sites/:id/files/*", async (c) => {
    const site = c.get("site");
    const raw = new URL(c.req.url).pathname.split("/files/").slice(1).join("/files/");
    const path = cleanPath(decodeURIComponent(raw));
    const { tree } = await resolveRef(c.env, site, c.req.query("ref") || "draft");
    const entry = tree.get(path);
    if (!entry) return c.json({ error: "找不到檔案：" + path }, 404);
    const etag = `"${entry.hash}"`;
    if (c.req.header("If-None-Match") === etag) return c.body(null, 304);
    const body = await blobStream(c.env, entry.hash);
    if (!body) return c.json({ error: "檔案內容遺失：" + path }, 500);
    return new Response(body, {
      headers: {
        "Content-Type": contentType(path),
        ETag: etag,
        "X-Content-Hash": entry.hash,
        "Cache-Control": "private, no-cache",
      },
    });
  });

  app.post("/api/sites/:id/commits", async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => null);
    if (!body || !Array.isArray(body.files)) throw new RepoError(400, "保存內容格式不正確。");
    const files = body.files.map((f) => {
      if (f.delete) return { path: f.path, delete: true };
      if (typeof f.text === "string") return { path: f.path, bytes: enc.encode(f.text) };
      if (typeof f.base64 === "string") return { path: f.path, bytes: fromBase64(f.base64) };
      throw new RepoError(400, "檔案缺少內容：" + f.path);
    });
    const result = await commitChanges(c.env, site.id, {
      files,
      base: body.base || {},
      author: c.get("user").email,
      message: message(body.message, `更新 ${files.length} 個檔案`),
      auto: body.auto === true,
    });
    const fresh = await getSite(c.env, site.id);
    const tree = await loadTree(c.env, result.commit.tree_id);
    const hashes = Object.fromEntries(files.map((f) => [cleanPath(f.path), tree.get(cleanPath(f.path))?.hash ?? null]));
    return c.json({
      commit: commitView(result.commit, fresh),
      changed: result.changed,
      noop: result.noop,
      hashes,
      site: siteView(c.env, fresh),
    });
  });

  app.get("/api/sites/:id/history", async (c) => {
    const site = c.get("site");
    const limit = Number(c.req.query("limit") || 50);
    const commits = site.draft_commit ? await history(c.env, site, limit) : [];
    return c.json({ commits: commits.map((x) => commitView(x, site)), site: siteView(c.env, site) });
  });

  // What 發布 would put live: the saved versions since the published one
  // (newest first, who made them and what they changed) and the files that differ.
  app.get("/api/sites/:id/pending", async (c) => {
    const site = c.get("site");
    if (!site.draft_commit || site.draft_commit === site.published_commit) return c.json({ commits: [], files: [], expected: expectedVersion(site) });
    const commits = [];
    // The published version may sit beside the draft (研究平台同步 published a
    // privacy removal alone, platform.js): then the walk stops at its parent.
    const liveCommit = site.published_commit ? await getCommit(c.env, site.published_commit) : null;
    const stops = new Set([site.published_commit, liveCommit?.parent_id].filter(Boolean));
    for (let id = site.draft_commit, n = 0; id && !stops.has(id) && n < 100; n++) {
      const commit = await getCommit(c.env, id);
      if (!commit) break;
      commits.push({ id: commit.id, short: commit.id.slice(0, 7), author: commit.author, message: commit.message, at: commit.created_at, changed: commit.changed });
      id = commit.parent_id;
    }
    const draft = await getCommit(c.env, site.draft_commit);
    const live = site.published_commit ? await getCommit(c.env, site.published_commit) : null;
    const files = diffTrees(await loadTree(c.env, live?.tree_id), await loadTree(c.env, draft.tree_id));
    return c.json({ commits, files, expected: expectedVersion(site) });
  });

  app.post("/api/sites/:id/publish", async (c) => {
    const site = c.get("site");
    if (c.get("role") !== "editor") throw new RepoError(403, "這個網站要由老師核准後發布。請按「請老師發布」。");
    const body = await c.req.json().catch(() => null);
    if (!body || Array.isArray(body) || typeof body !== "object" || (body.commit != null && typeof body.commit !== "string"))
      throw new RepoError(400, "請重新確認發布版本。");
    requireVersion(site, body?.expected);
    if (body.commit != null && body.commit !== site.draft_commit) throw new RepoError(409, "這不是剛才確認的草稿。請重新確認要發布的內容。");
    const editor = c.get("user").email;
    const undoId = site.published_commit && site.published_commit !== site.draft_commit ? crypto.randomUUID() : null;
    await publish(c.env, site.id, body.commit, { actor: editor, editor, expected: expectedVersion(site), clearRequests: true, offerUndo: undoId });
    const inline = later(c, backupToGitHub(c.env, site.id, fetchImpl));
    if (inline) await inline;
    return c.json({ site: siteView(c.env, await getSite(c.env, site.id)), undoId });
  });

  app.post("/api/sites/:id/publish/undo", async (c) => {
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以撤回發布。");
    const body = await c.req.json().catch(() => null);
    if (typeof body?.undoId !== "string" || !body.undoId || "commit" in body)
      throw new RepoError(400, "請從剛才的發布結果回到上一版。");
    const site = await undoPublication(c.env, c.get("site"), {
      editor: c.get("user").email, undoId: body.undoId, expected: body.expected,
    });
    return c.json({ site: siteView(c.env, site) });
  });

  app.post("/api/sites/:id/restore", async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => ({}));
    if (typeof body?.commit !== 'string' || !body.commit) throw new RepoError(400, "請指定要還原的版本。");
    requireVersion(site, body?.expected);
    const result = await restoreCommit(c.env, site.id, body.commit, { author: c.get("user").email, expectedDraft:site.draft_commit });
    const fresh = await getSite(c.env, site.id);
    return c.json({ commit: commitView(result.commit, fresh), changed: result.changed, noop: result.noop, site: siteView(c.env, fresh) });
  });

  // 研究室檔案 (lab.js): the lab in its own words, read by every AI request.
  app.get("/api/sites/:id/lab", async (c) => c.json({ profile: await labProfile(c.env, c.get("site").id) }));
  app.put("/api/sites/:id/lab", async (c) => {
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以改研究室檔案。");
    const body = await c.req.json().catch(() => ({}));
    // 主持人資料 comes from the research platform (platform.js), not this form: kept as it is.
    const kept = (await labProfile(c.env, c.get("site").id)).teacher;
    const profile = cleanProfile({ ...body.profile, teacher: kept });
    await setSetting(c.env, "lab:" + c.get("site").id, Object.keys(profile).length ? JSON.stringify(profile) : null, c.get("user").email);
    return c.json({ profile });
  });

  // Both AI features share one key, one daily cap per site and one on/off
  // switch per site (the admin's 「AI 助手設定」 page).
  const aiGate = async (c) => {
    const site = c.get("site");
    const config = await aiConfig(c.env);
    if (!config.key) throw new RepoError(503, "AI 功能尚未設定（管理者需要在「AI 助手設定」放入 API 金鑰）。");
    if (!aiEnabledFor(config, site.id)) throw new RepoError(403, "管理者沒有為這個網站開啟 AI 功能。");
    return { site, config, ...(await pointsLeft(c.env, site, config, await planFor(c))) };
  };

  // One sentence in, three contrast-checked themes out.
  app.post("/api/sites/:id/ai-theme", async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    const themes = await aiThemes(c.env, body.description, fetchImpl, config.key);
    await logEvent(c.env, site.id, "ai_theme", null, c.get("user").email, String(body.description || "").slice(0, 300), undefined, FEATURE_POINTS.ai_theme);
    return c.json({ themes, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_theme) });
  });

  // The editing assistant: proposals only; the editor applies what the teacher accepts.
  app.post("/api/sites/:id/assistant", async (c) => {
    const { site, config, remaining, plan } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    if (body.command && !hasFeature(plan, "commands"))
      throw new RepoError(403, `「${FEATURES.commands}」是 ${planWith("commands")} 方案的功能，這個網站目前是${plan.name}。直接用文字告訴助手想怎麼改，一樣可以。`, { upgrade: "commands" });
    const models = usableModels(config, plan.maxTier);
    const lab = await labText(c.env, site);
    const email = c.get("user").email;
    const run = async (onText) => {
      const result = await aiAssist(c.env, body, fetchImpl, config.key, Date.now(), lab, models, config.providerKeys, onText);
      result.modelName = modelName(result.model, models);
      result.points = assistPoints(result.model, models);
      await logEvent(c.env, site.id, "ai_assist", null, email, `〔${result.modelName}〕` + (body.command ? "[" + String(body.command).slice(0, 20) + "] " : "") + String(body.message || "").slice(0, 300), undefined, result.points);
      return { ...result, remaining: Math.max(0, remaining - result.points) };
    };
    if (c.req.query("stream") !== "1") return c.json(await run(null));
    // 邊寫邊顯示: JSON lines — { type: "text", text } as Claude writes, then
    // { type: "done", result } (or { type: "error", status, error }).
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    const send = (ev) => writer.write(utf8enc.encode(JSON.stringify(ev) + "\n"));
    const work = (async () => {
      try {
        await send({ type: "done", result: await run((text) => send({ type: "text", text })) });
      } catch (e) {
        await send({ type: "error", ...(await keepFailure(c, e)) });
      } finally {
        await writer.close().catch(() => {});
      }
    })();
    later(c, work);
    return new Response(readable, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
  });

  // 用訊息修改 (remote.js): one sentence in, the draft changed, a preview link
  // back; then 還原 or 發布. The lab platform's LINE bot reaches the same
  // functions through a service binding (entry.js); these routes are the same
  // thing for a signed-in teacher.
  app.post("/api/sites/:id/remote/edit", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await remoteEdit(c.env, c.get("site"), { email: c.get("user").email, message: body.message, page: body.page }, { fetchImpl }));
  });
  app.post("/api/sites/:id/remote/undo", async (c) => c.json(await remoteUndo(c.env, c.get("site"), { email: c.get("user").email })));
  app.post("/api/sites/:id/remote/publish", async (c) => {
    const { later: work, ...result } = await remotePublish(c.env, c.get("site"), { email: c.get("user").email }, { backup: (id) => backupToGitHub(c.env, id, fetchImpl) });
    if (work) {
      const inline = later(c, work);
      if (inline) await inline;
    }
    return c.json(result);
  });

  // 請老師發布: someone who may not publish asks the site's teachers to look
  // and publish; a teacher may send it back with a note. One request per
  // site, cleared when the site is published.
  app.post("/api/sites/:id/review", async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => ({}));
    if (!site.draft_commit || site.draft_commit === site.published_commit) throw new RepoError(400, "沒有還沒發布的修改。");
    requireVersion(site, body?.expected);
    const review = { id: crypto.randomUUID(), status: "waiting", by: c.get("user").email, note: String(body.note || "").slice(0, 500), at: Date.now(), draft: site.draft_commit };
    await saveReleaseSetting(c.env, site, {
      key: "review:" + site.id, value: review, actor: review.by, kind: "review_request", detail: review.note, editor: false,
    });
    return c.json({ review });
  });
  app.post("/api/sites/:id/review/return", async (c) => {
    const site = c.get("site");
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以退回。");
    const key = "review:" + site.id;
    const previous = (await getSettings(c.env, [key]))[key];
    const current = JSON.parse(previous || "null");
    if (!current || current.status !== "waiting") throw new RepoError(404, "沒有等待核准的修改。");
    const body = await c.req.json().catch(() => ({}));
    if (body?.review !== (current.id ?? current.at)) throw new RepoError(409, "請求已變更，請重新確認要回覆的版本。");
    const review = { ...current, status: "returned", reply: String(body.note || "").slice(0, 500), replyBy: c.get("user").email, replyAt: Date.now() };
    await saveReleaseSetting(c.env, site, {
      key, value: review, previous, actor: review.replyBy, kind: "review_return", detail: review.reply,
    });
    return c.json({ review });
  });

  // 排程發布 (schedule.js): teachers only, like 發布.
  app.put("/api/sites/:id/schedule", needFeature("schedule"), async (c) => {
    if (c.get("role") !== "editor") throw new RepoError(403, "這個網站要由老師核准後發布。");
    const body = await c.req.json().catch(() => ({}));
    requireVersion(c.get("site"), body?.expected);
    return c.json({ schedule: await setSchedule(c.env, c.get("site"), body.at, c.get("user").email) });
  });
  app.delete("/api/sites/:id/schedule", async (c) => {
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以取消預約。");
    const body = await c.req.json().catch(() => null);
    await cancelSchedule(c.env, c.get("site"), c.get("user").email, Date.now(), body?.schedule ?? null);
    return c.json({ schedule: null });
  });

  // 在頁面上留言: notes on a section for the people who edit the site.
  // Open ones, and those resolved in the last 14 days.
  const commentView = (x) => ({ id: x.id, page: x.page, section: x.section, anchor: x.anchor, body: x.body, author: x.author, at: x.created_at, resolvedBy: x.resolved_by, resolvedAt: x.resolved_at });
  app.get("/api/sites/:id/comments", async (c) => {
    const site = c.get("site");
    const { results } = await c.env.DB.prepare("SELECT * FROM comments WHERE site_id = ? AND (resolved_at IS NULL OR resolved_at > ?) ORDER BY created_at DESC LIMIT 200")
      .bind(site.id, Date.now() - 14 * 86400000)
      .all();
    return c.json({ comments: results.map(commentView) });
  });
  app.post("/api/sites/:id/comments", needFeature("comments"), async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => ({}));
    const text = String(body.body || "").trim().slice(0, 1000);
    const page = String(body.page || "").slice(0, 200);
    if (!text) throw new RepoError(400, "留言是空的。");
    if (!/\.html?$/i.test(page)) throw new RepoError(400, "不知道是哪一頁。");
    const row = await c.env.DB.prepare("INSERT INTO comments (site_id, page, section, anchor, body, author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *")
      .bind(site.id, page, Math.max(0, Number(body.section) | 0), String(body.anchor || "").slice(0, 120), text, c.get("user").email, Date.now())
      .first();
    return c.json({ comment: commentView(row) }, 201);
  });
  app.put("/api/sites/:id/comments/:cid", async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => ({}));
    const done = !!body.resolved;
    await c.env.DB.prepare("UPDATE comments SET resolved_by = ?, resolved_at = ? WHERE id = ? AND site_id = ?")
      .bind(done ? c.get("user").email : null, done ? Date.now() : null, Number(c.req.param("cid")), site.id)
      .run();
    return c.json({ ok: true });
  });
  app.delete("/api/sites/:id/comments/:cid", async (c) => {
    const site = c.get("site");
    const row = await c.env.DB.prepare("SELECT author FROM comments WHERE id = ? AND site_id = ?").bind(Number(c.req.param("cid")), site.id).first();
    if (!row) return c.json({ ok: true });
    if (row.author !== c.get("user").email && c.get("role") !== "editor") throw new RepoError(403, "只有留言的人或老師可以刪掉留言。");
    await c.env.DB.prepare("DELETE FROM comments WHERE id = ? AND site_id = ?").bind(Number(c.req.param("cid")), site.id).run();
    return c.json({ ok: true });
  });

  // 草稿分享連結 (sites.js serves them): made by anyone who edits the site.
  const linkView = (env, site, l, now = Date.now()) => ({
    token: l.token,
    url: publicUrl(env, site.slug) + "_draft/" + l.token + "/",
    snapshot: !!l.commit_id,
    by: l.created_by,
    at: l.created_at,
    expires: l.expires_at,
    active: !l.revoked_at && l.expires_at > now,
  });
  app.get("/api/sites/:id/preview-links", async (c) => {
    const site = c.get("site");
    const { results } = await c.env.DB.prepare("SELECT * FROM preview_links WHERE site_id = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 20").bind(site.id).all();
    return c.json({ links: results.map((l) => linkView(c.env, site, l)) });
  });
  app.post("/api/sites/:id/preview-links", needFeature("preview"), async (c) => {
    const site = c.get("site");
    if (!site.draft_commit) throw new RepoError(400, "這個網站還沒有任何版本。");
    const body = await c.req.json().catch(() => ({}));
    const privacyKey = "platform-withdrawn:" + site.id;
    const rules = (await getSettings(c.env,[privacyKey]))[privacyKey] ?? null;
    if (rules) {
      const { assertPublishable } = await import("./platform.js");
      await assertPublishable(c.env, (await resolveRef(c.env,site,"draft")).tree, rules);
    }
    const days = Math.min(Math.max(Math.round(Number(body?.days) || 7), 1), 30);
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const now = Date.now();
    const row = { token, site_id: site.id, commit_id: body?.snapshot === false ? null : site.draft_commit, created_by: c.get("user").email, created_at: now, expires_at: now + days * 86400000 };
    const saved = await c.env.DB.prepare(`INSERT INTO preview_links (token,site_id,commit_id,created_by,created_at,expires_at)
      SELECT ?,?,?,?,?,? FROM sites WHERE id=? AND draft_commit=? AND (SELECT value FROM settings WHERE key=?) IS ?`)
      .bind(row.token,row.site_id,row.commit_id,row.created_by,row.created_at,row.expires_at,site.id,site.draft_commit,privacyKey,rules).run();
    if (!saved.meta.changes) throw new RepoError(409,"版本或公開名單已變更，請重新預覽。");
    await logEvent(c.env, site.id, "preview_link", row.commit_id, row.created_by, `${days} 天`);
    return c.json({ link: linkView(c.env, site, row) }, 201);
  });
  app.delete("/api/sites/:id/preview-links/:token", async (c) => {
    const site = c.get("site");
    await c.env.DB.prepare("UPDATE preview_links SET revoked_at = ? WHERE token = ? AND site_id = ?").bind(Date.now(), c.req.param("token"), site.id).run();
    return c.json({ ok: true });
  });

  // 網站造訪統計: daily views and the most visited pages (sites.js countView).
  app.get("/api/sites/:id/stats", async (c) => {
    const site = c.get("site");
    // 免費版 sees the last 7 days; plans with 30 天造訪統計 see what they ask for.
    const days = hasFeature(await planFor(c), "stats30") ? Math.min(Math.max(Number(c.req.query("days")) || 30, 7), 365) : 7;
    const day = (ms) => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const now = Date.now();
    const from = day(now - (days - 1) * 86400000);
    const prevFrom = day(now - (2 * days - 1) * 86400000);
    const daily = (await c.env.DB.prepare("SELECT day, SUM(views) AS views FROM page_views WHERE site_id = ? AND day >= ? GROUP BY day ORDER BY day").bind(site.id, from).all()).results;
    const pages = (
      await c.env.DB.prepare("SELECT path, SUM(views) AS views FROM page_views WHERE site_id = ? AND day >= ? GROUP BY path ORDER BY views DESC LIMIT 10").bind(site.id, from).all()
    ).results;
    const prev = await c.env.DB.prepare("SELECT COALESCE(SUM(views), 0) AS views FROM page_views WHERE site_id = ? AND day >= ? AND day < ?").bind(site.id, prevFrom, from).first();
    return c.json({ days, from, daily, pages, total: daily.reduce((n, d) => n + d.views, 0), previous: prev?.views || 0 });
  });

  // Who else is editing: the caller's heartbeat in, everyone else seen in the
  // last 90 seconds out. page null means the caller left.
  app.post("/api/sites/:id/presence", async (c) => {
    const site = c.get("site");
    const me = c.get("user").email;
    const body = await c.req.json().catch(() => ({}));
    const now = Date.now();
    const page = body.page == null ? null : String(body.page).slice(0, 200);
    if (body.leave) await c.env.DB.prepare("DELETE FROM presence WHERE site_id = ? AND email = ?").bind(site.id, me).run();
    else
      await c.env.DB.prepare(
        "INSERT INTO presence (site_id, email, page, at) VALUES (?, ?, ?, ?) ON CONFLICT(site_id, email) DO UPDATE SET page = excluded.page, at = excluded.at",
      )
        .bind(site.id, me, page, now)
        .run();
    const { results } = await c.env.DB.prepare("SELECT email, page, at FROM presence WHERE site_id = ? AND email != ? AND at > ? ORDER BY email")
      .bind(site.id, me, now - PRESENCE_TTL)
      .all();
    return c.json({ others: results });
  });

  // 發布前檢查: outside links on the changed pages (links.js).
  app.post("/api/sites/:id/check-links", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json({ results: await checkLinks(body.urls, fetchImpl) });
  });

  // The lab's ORCID iD, shared by everyone who edits the site: the editor
  // compares the ORCID record with the publication pages.
  app.get("/api/sites/:id/orcid", async (c) => {
    const key = "orcid:" + c.get("site").id;
    return c.json({ orcid: (await getSettings(c.env, [key]))[key] || null });
  });
  app.put("/api/sites/:id/orcid", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const raw = String(body.orcid ?? "").trim();
    const orcid = raw ? parseOrcid(raw) : null;
    if (raw && !orcid) throw new RepoError(400, "看不懂這個 ORCID。格式像 0000-0002-1825-0097，可以直接貼 ORCID 網址。");
    await setSetting(c.env, "orcid:" + c.get("site").id, orcid, c.get("user").email);
    return c.json({ orcid });
  });

  // 每月體檢: the last health check's score and top findings, kept so the
  // editor knows when the next one is due and the site list can show it.
  app.put("/api/sites/:id/health-report", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const score = Math.round(Number(body.score));
    if (!Number.isFinite(score) || score < 0 || score > 100) throw new RepoError(400, "體檢分數不正確。");
    const top = (Array.isArray(body.top) ? body.top : []).slice(0, 3).map((x) => ({ id: String(x?.id || "").slice(0, 40), title: String(x?.title || "").slice(0, 80) })).filter((x) => x.id && x.title);
    const report = { at: Date.now(), score, count: Math.max(0, Math.min(999, Number(body.count) || top.length)), top, by: c.get("user").email };
    await setSetting(c.env, "health:" + c.get("site").id, JSON.stringify(report), c.get("user").email);
    return c.json({ report });
  });

  // 網站體檢: the editor's findings ordered and worded by the AI.
  app.post("/api/sites/:id/health", async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await aiHealth(c.env, { ...body, lab: site.name, profile: await labText(c.env, site) }, fetchImpl, config.key);
    await logEvent(c.env, site.id, "ai_health", null, c.get("user").email, null, undefined, FEATURE_POINTS.ai_health);
    return c.json({ ...result, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_health) });
  });

  // 從我的資料帶入: a CV (PDF, or the text of a Word file) or an old website →
  // the teacher's details sorted for the site. Nothing is written here.
  app.post("/api/sites/:id/import-profile", async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    let source;
    let pages = [];
    let pdfs = [];
    if (body.pdf) source = { pdf: body.pdf };
    else if (body.url || Array.isArray(body.urls)) {
      // 整站讀取: the old site (or the pages the teacher ticked after a web
      // search), up to 20 pages, and the CV PDFs they link to.
      try {
        const got = await crawlSite(body.urls || [body.url], fetchImpl);
        source = { text: got.text, kind: "web", url: (body.urls || [body.url])[0], pdfs: got.pdfs.map((x) => x.base64) };
        pages = got.pages;
        pdfs = got.pdfs.map((x) => x.url);
      } catch (e) {
        throw new RepoError(e.status || 400, e.message);
      }
    } else source = { text: body.text, kind: "word" };
    const result = await aiProfileImport(c.env, source, fetchImpl, config.key, await labText(c.env, site));
    await logEvent(c.env, site.id, "ai_import", null, c.get("user").email, body.url ? String(body.url).slice(0, 200) : body.pdf ? "PDF" : "Word", undefined, FEATURE_POINTS.ai_import);
    return c.json({ ...result, pages, pdfs, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_import) });
  });

  // AI 上網找老師: name and school → candidate pages (web search). The teacher
  // ticks theirs, which are then read by import-profile.
  app.post("/api/sites/:id/find-teacher", needFeature("find"), async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await aiFindTeacher(c.env, body, fetchImpl, config.key);
    await logEvent(c.env, site.id, "ai_search", null, c.get("user").email, `${String(body.name || "").slice(0, 40)} / ${String(body.school || "").slice(0, 80)}（搜尋 ${result.searches} 次）`, undefined, FEATURE_POINTS.ai_search);
    return c.json({ ...result, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_search) });
  });

  // 活動快報: a sentence (and a photo) → a news draft in both languages.
  // 招生報名表 and 訪客問答: settings and what came in. Visitors' details and
  // questions are for the site's teachers only.
  const teachersOnly = async (c, next) => {
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以看報名資料和訪客的問題。");
    await next();
  };
  app.get("/api/sites/:id/intake-review", async (c) => {
    const showForm = c.get("role") === "editor" && hasFeature(await planFor(c), "forms");
    return c.json(await intakeStatus(c.env, c.get("site"), { showForm }));
  });
  app.put("/api/sites/:id/intake-review", async (c) => {
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以登記招生核對紀錄。");
    const body = await c.req.json().catch(() => null);
    const review = await confirmIntake(c.env, c.get("site"), c.get("user").email, body);
    return c.json({ review });
  });
  app.get("/api/sites/:id/form", teachersOnly, async (c) => {
    const id = c.get("site").id;
    return c.json({ settings: (await visitorSettings(c.env, id)).form, entries: await formEntries(c.env, id) });
  });
  app.put("/api/sites/:id/form", teachersOnly, needFeature("forms"), async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => ({}));
    if (body.on === true) {
      if (!site.published_commit) throw new RepoError(400, "網站還沒發布，訪客看不到表單。請先發布網站再開啟。");
      const { tree } = await resolveRef(c.env, site, "published");
      if (!tree.has(cleanForm(body).page)) throw new RepoError(400, "已發布的網站裡沒有這一頁，請選另一頁放報名表。");
    }
    await saveForm(c.env, site.id, body, c.get("user").email);
    await logEvent(c.env, site.id, "form", null, c.get("user").email, body.on === true ? "開啟報名表" : "關閉報名表");
    return c.json({ settings: (await visitorSettings(c.env, site.id)).form });
  });
  app.put("/api/sites/:id/form/entries/:eid", teachersOnly, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    await markEntry(c.env, c.get("site").id, Number(c.req.param("eid")), body.read !== false);
    return c.json({ entries: await formEntries(c.env, c.get("site").id) });
  });
  app.delete("/api/sites/:id/form/entries/:eid", teachersOnly, async (c) => {
    await deleteEntry(c.env, c.get("site").id, Number(c.req.param("eid")));
    return c.json({ entries: await formEntries(c.env, c.get("site").id) });
  });
  app.get("/api/sites/:id/ask", teachersOnly, async (c) => {
    const id = c.get("site").id;
    return c.json({ settings: (await visitorSettings(c.env, id)).ask, questions: await askedQuestions(c.env, id) });
  });
  app.put("/api/sites/:id/ask", teachersOnly, needFeature("ask"), async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => ({}));
    if (body.on === true) {
      const config = await aiConfig(c.env);
      if (!aiEnabledFor(config, site.id)) throw new RepoError(400, "這個網站沒有開啟 AI，訪客問答沒辦法回答。");
      if (!site.published_commit) throw new RepoError(400, "網站還沒發布。請先發布網站再開啟。");
    }
    await saveAsk(c.env, site.id, body, c.get("user").email);
    await logEvent(c.env, site.id, "ask", null, c.get("user").email, body.on === true ? "開啟訪客問答" : "關閉訪客問答");
    return c.json({ settings: (await visitorSettings(c.env, site.id)).ask });
  });

  // 從研究平台同步: the last runs, a preview of what would change, and applying it as a version.
  app.get("/api/sites/:id/platform", async (c) => c.json(await platformView(c.env, c.get("site"))));
  app.post("/api/sites/:id/platform/preview", async (c) => {
    if (!platformAvailable(c.env)) throw new RepoError(404, "這個 LabSite 沒有接上研究平台。");
    return c.json(await previewSync(c.env, c.get("site")));
  });
  app.post("/api/sites/:id/platform/sync", async (c) => {
    if (!platformAvailable(c.env)) throw new RepoError(404, "這個 LabSite 沒有接上研究平台。");
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以從研究平台同步。");
    const result = await runSync(c.env, c.get("site"), { source: "manual", actor: c.get("user").email });
    const fresh = await getSite(c.env, c.get("site").id);
    return c.json({ ...result, site: siteView(c.env, fresh), platform: await platformView(c.env, fresh) });
  });

  // 新論文自動上架: what the weekly check found; look now; done with these.
  app.get("/api/sites/:id/papers", async (c) => c.json(hasFeature(await planFor(c), "papers") ? await papersView(c.env, c.get("site").id) : { orcid: null, checkedAt: null, items: [] }));
  app.post("/api/sites/:id/papers/check", needFeature("papers"), async (c) => {
    const site = c.get("site");
    const before = await papersView(c.env, site.id);
    if (before.checkedAt && Date.now() - before.checkedAt < 60_000) return c.json(before);
    const r = await checkPapers(c.env, site, await planFor(c), fetchImpl);
    if (!r) throw new RepoError(400, "這個網站還沒有記住 ORCID。請先到「加論文 › 一次匯入多篇 › ORCID」貼上 ORCID 並勾「記住這個 ORCID」。");
    return c.json(r);
  });
  app.post("/api/sites/:id/papers/dismiss", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await dismissPapers(c.env, c.get("site").id, body.keys));
  });

  // 社群貼文: one news item → posts for Facebook, LinkedIn and Threads, and a headline for the picture.
  app.post("/api/sites/:id/social-post", needFeature("social"), async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await aiSocialPost(c.env, { text: body.text, date: body.date, link: body.link, name: site.name }, fetchImpl, config.key, await labText(c.env, site));
    await logEvent(c.env, site.id, "ai_social", null, c.get("user").email, String(body.text || "").slice(0, 200), undefined, FEATURE_POINTS.ai_social);
    return c.json({ ...result, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_social) });
  });

  // 年度成果報告: the summary paragraph, from the year's lists the editor read off the site.
  app.post("/api/sites/:id/report-summary", needFeature("report"), async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await aiReportSummary(c.env, { year: body.year, name: site.name, publications: body.publications, news: body.news, members: body.members }, fetchImpl, config.key, await labText(c.env, site));
    await logEvent(c.env, site.id, "ai_report", null, c.get("user").email, String(body.year), undefined, FEATURE_POINTS.ai_report);
    return c.json({ ...result, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_report) });
  });

  app.post("/api/sites/:id/quick-news", async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await aiQuickNews(c.env, body, fetchImpl, config.key, await labText(c.env, site));
    await logEvent(c.env, site.id, "ai_news", null, c.get("user").email, String(body.text || "").slice(0, 200), undefined, FEATURE_POINTS.ai_news);
    return c.json({ ...result, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_news) });
  });

  // 照片說明與替代文字 (vision): suggestions only.
  app.post("/api/sites/:id/describe-photo", async (c) => {
    const { site, config, remaining } = await aiGate(c);
    const body = await c.req.json().catch(() => ({}));
    const result = await aiDescribePhoto(c.env, body, fetchImpl, config.key, await labText(c.env, site));
    await logEvent(c.env, site.id, "ai_photo", null, c.get("user").email, String(body.note || "").slice(0, 200), undefined, FEATURE_POINTS.ai_photo);
    return c.json({ ...result, remaining: Math.max(0, remaining - FEATURE_POINTS.ai_photo) });
  });

  app.get("/api/sites/:id/export", async (c) => {
    const site = c.get("site");
    const ref = c.req.query("ref") || "draft";
    const { commit, tree } = await resolveRef(c.env, site, ref);
    if (!commit || !tree.size) throw new RepoError(404, "這個版本沒有可下載的內容。");
    const name = `${site.slug}-${commit.id.slice(0, 7)}.zip`;
    const now = new Date();
    // A ZIP comment keeps the normal static site file set identical. Only the
    // server's immutable tree id is trusted for a match, never a user-supplied hash.
    const comment = JSON.stringify({
      format: "LabSite/1", site: site.slug, commit: commit.id, tree: commit.tree_id,
      published: commit.id === site.published_commit, exportedAt: now.toISOString(),
    });
    const files = verifiedFiles(c.env, tree);
    const large = [...tree.values()].reduce((n, entry) => n + entry.size, 0) > 12 * 1024 * 1024;
    const body = large ? zipStream(files, now, comment) : zip(await Array.fromAsync(files), now, comment);
    return new Response(body, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${name}"`,
        "X-LabSite-Tree": commit.tree_id,
        "Cache-Control": "private, no-store",
      },
    });
  });

  /* ---------------------------------- 學生與助理: teachers invite their own */
  // A teacher (editor) adds students and assistants to their own site, only
  // as contributors (they ask the teacher to publish), and makes their
  // one-time sign-in links. A link is only made for someone whose only
  // membership is this site, so no teacher can sign in as a colleague.
  const LINKS_PER_DAY = 30;
  const teacherOnly = async (c, next) => {
    if (c.get("role") !== "editor") throw new RepoError(403, "只有老師可以邀請學生和助理。");
    await next();
  };
  const teamView = async (env, siteId) => {
    const members = await membersOf(env, siteId);
    return members.map((m) => ({ email: m.email, role: m.role === "contributor" ? "contributor" : "editor", addedAt: m.added_at }));
  };
  app.get("/api/sites/:id/team", teacherOnly, async (c) => c.json({ members: await teamView(c.env, c.get("site").id), max: (await planFor(c)).members }));
  app.post("/api/sites/:id/team", teacherOnly, async (c) => {
    const site = c.get("site");
    const body = await c.req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RepoError(400, "Email 格式不正確：" + (body.email || ""));
    if (isAdmin(c.env, email)) throw new RepoError(400, "這是管理者的帳號，不需要邀請。");
    const members = await membersOf(c.env, site.id);
    const already = members.find((m) => m.email === email);
    if (already && already.role !== "contributor") throw new RepoError(400, "這位已經是這個網站的老師。");
    if (!already) {
      const plan = await planFor(c);
      if (members.length >= plan.members)
        throw new RepoError(400, `${plan.name}的網站最多 ${plan.members} 位成員。請先移除畢業的學生${plan.id === "free" || plan.id === "pro" ? "，或升級方案" : ""}。`, { upgrade: "members" });
      await addMember(c.env, site.id, email, c.get("user").email);
      await setMemberRole(c.env, site.id, email, "contributor", c.get("user").email);
    }
    return c.json({ members: await teamView(c.env, site.id) });
  });
  app.delete("/api/sites/:id/team/:email", teacherOnly, async (c) => {
    const site = c.get("site");
    const email = decodeURIComponent(c.req.param("email")).trim().toLowerCase();
    const m = (await membersOf(c.env, site.id)).find((x) => x.email === email);
    if (!m) throw new RepoError(404, "這個人不是網站成員。");
    if (m.role !== "contributor") throw new RepoError(403, "老師只能移除學生和助理；要移除其他老師，請找管理者。");
    await removeMember(c.env, site.id, email, c.get("user").email);
    return c.json({ members: await teamView(c.env, site.id) });
  });
  app.post("/api/sites/:id/team/:email/link", teacherOnly, async (c) => {
    const site = c.get("site");
    const email = decodeURIComponent(c.req.param("email")).trim().toLowerCase();
    if (c.get("user").via === "access") throw new RepoError(400, "這個平台用 Cloudflare Access 登入，學生直接用 Email 登入即可。");
    const mine = await membershipsOf(c.env, email);
    if (!mine.some((m) => m.site_id === site.id && m.role === "contributor")) throw new RepoError(404, "請先把這位加成這個網站的學生或助理。");
    if (isAdmin(c.env, email) || mine.some((m) => m.site_id !== site.id))
      throw new RepoError(403, "這位同時是其他網站的成員，登入連結要請管理者產生；或請他在已登入的裝置按「其他裝置登入」。");
    const today = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE site_id = ? AND kind = 'team_link' AND created_at > ?")
      .bind(site.id, Date.now() - 24 * 3600 * 1000)
      .first();
    if (Number(today?.n || 0) >= LINKS_PER_DAY) throw new RepoError(429, "今天產生的登入連結太多了，明天再試，或請管理者協助。");
    const { token, expiresAt } = await createInvite(c.env, email, c.get("user").email);
    await logEvent(c.env, site.id, "team_link", null, c.get("user").email, email);
    return c.json({ email, url: new URL(c.req.url).origin + "/?invite=" + token, expiresAt });
  });

  /* ------------------------------------------------- admin per site */
  app.post("/api/sites/:id/members", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    await addMember(c.env, c.get("site").id, body.email, c.get("user").email);
    return c.json({ members: await membersOf(c.env, c.get("site").id) });
  });

  app.put("/api/sites/:id/members/:email", requireAdmin, async (c) => {
    const body = await c.req.json().catch(() => ({}));
    await setMemberRole(c.env, c.get("site").id, decodeURIComponent(c.req.param("email")), body.role, c.get("user").email);
    return c.json({ members: await membersOf(c.env, c.get("site").id) });
  });

  app.delete("/api/sites/:id/members/:email", requireAdmin, async (c) => {
    await removeMember(c.env, c.get("site").id, decodeURIComponent(c.req.param("email")), c.get("user").email);
    return c.json({ members: await membersOf(c.env, c.get("site").id) });
  });

  app.post("/api/sites/:id/backup", requireAdmin, async (c) => {
    const status = await backupToGitHub(c.env, c.get("site").id, fetchImpl);
    return c.json({ status, site: siteView(c.env, await getSite(c.env, c.get("site").id)) });
  });

  app.all("/api/*", (c) => c.json({ error: "沒有這個 API。" }, 404));

  // 用研究平台登入 (platform.js): Cloudflare Access protects only this path.
  app.get("/sso", (c) => ssoResponse(c.req.raw, c.env, fetchImpl));

  /* ------------------------------------------------------ the editor */
  app.all("*", (c) => (c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.text("LabSite Cloud API", 200)));

  return app;
}

// Workers entry: the API and editor, plus the hourly backup (wrangler.api.toml [triggers]).
const app = createApp();
// The Durable Object class the AI_RELAY binding names (wrangler.api.toml).
export { AiRelay };
// 研究室平台的入口 (entry.js): a named entrypoint other Workers of this
// account bind to (service binding, entrypoint "remote"). Never public.
export const remote = createRemote();

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
  // Every 10 minutes: 排程發布 (schedule.js). Hourly (minute 17) also: move
  // sites off Google Sheets, apply one-off site fixes (patches.js), new papers
  // from ORCID, 研究平台同步 (platform.js), then back up to GitHub.
  scheduled(event, env, ctx) {
    const hourly = event.cron !== "*/10 * * * *";
    ctx.waitUntil(runMaintenance(env, hourly, {
      release: runSchedules,
      ...(hourly ? {
        sheets: moveSitesOffSheets,
        patches: applyPatches,
        papers: checkAllPapers,
        platform: syncAllPlatform,
        forms: purgeForms,
        backup: backupAll,
      } : {}),
    }));
  },
};
