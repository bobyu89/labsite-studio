// 方案 on the server: which plan a site has, what it has used this month, and
// the address a paid site is served at. The rules themselves are in
// src/site/plans.js; this file stores and resolves them.
//
// settings:  plan:<siteId>   = { plan, until, domain, parent, by, at }
//            domain:<host>   = <siteId>       (the reverse of `domain`)
// `parent`: a further site of a Max plan; it uses its parent's plan and points.
import { RepoError, getSettings, setSetting } from "./repo.js";
import { planOf, PLANS, PLAN_IDS, cleanDomain } from "../../src/site/plans.js";

const parse = (value) => {
  try {
    const r = JSON.parse(value);
    return r && typeof r === "object" ? r : {};
  } catch {
    return {};
  }
};

// Every stored record: Map(siteId → record). One query; a platform has few sites.
export async function planRecords(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'plan:%'").all();
  return new Map(results.map((r) => [r.key.slice(5), parse(r.value)]));
}

// → the plan in force for a site, with the sites that share it:
// { id, name, …limits, until, expired, was, root, group: [siteIds], child, host }
export function resolvePlan(records, siteId, now = Date.now()) {
  const own = records.get(siteId) || {};
  const root = own.parent && records.has(own.parent) && !records.get(own.parent).parent ? own.parent : siteId;
  const plan = planOf(records.get(root), now);
  const group = [root, ...[...records].filter(([id, r]) => r.parent === root && id !== root).map(([id]) => id)];
  return { ...plan, root, group, child: root !== siteId, host: own.domain || null };
}

export const sitePlan = async (env, siteId, now = Date.now()) => resolvePlan(await planRecords(env), siteId, now);

// The admin sets a site's plan, its end date and its own domain.
// patch: { plan, until (ms or null), domain ("" removes) } — only what is present changes.
export async function setPlan(env, siteId, patch, actor, now = Date.now()) {
  const records = await planRecords(env);
  const old = records.get(siteId) || {};
  const next = { ...old, by: actor, at: now };
  if (patch.plan !== undefined) {
    if (!PLAN_IDS.includes(patch.plan)) throw new RepoError(400, "沒有這個方案。");
    if (old.parent) throw new RepoError(400, "這個網站跟著另一個網站的 Max 方案，請到那個網站改方案。");
    next.plan = patch.plan;
  }
  if (patch.until !== undefined) {
    const until = patch.until === null || patch.until === "" ? null : Number(patch.until);
    if (until !== null && (!Number.isFinite(until) || until < now)) throw new RepoError(400, "到期日要在今天之後。");
    next.until = until;
  }
  if (patch.domain !== undefined) {
    const host = cleanDomain(patch.domain);
    if (host === null) throw new RepoError(400, "網域格式不正確。請只填網域，例如 wanglab.tw。");
    const planId = records.get(old.parent || "")?.plan ?? next.plan;
    if (host && !PLANS[PLAN_IDS.includes(planId) ? planId : "beta"].domain) throw new RepoError(400, "免費版不能設定自己的網域，請先改成 Pro 或 Max。");
    if (host) {
      const taken = (await getSettings(env, ["domain:" + host]))["domain:" + host];
      if (taken && taken !== siteId) throw new RepoError(409, "這個網域已經用在另一個網站。");
    }
    if (old.domain && old.domain !== host) await setSetting(env, "domain:" + old.domain, null);
    if (host) await setSetting(env, "domain:" + host, siteId, actor, now);
    next.domain = host || null;
  }
  await setSetting(env, "plan:" + siteId, JSON.stringify(next), actor, now);
  records.set(siteId, next);
  return resolvePlan(records, siteId, now);
}

// A further site made under a Max plan shares the first site's plan.
export const joinPlan = (env, siteId, root, actor, now = Date.now()) =>
  setSetting(env, "plan:" + siteId, JSON.stringify({ parent: root, by: actor, at: now }), actor, now);

// The site a visitor's hostname belongs to (with or without www.), or null.
export async function siteIdForHost(env, hostname) {
  const host = String(hostname || "").toLowerCase();
  const bare = host.replace(/^www\./, "");
  const keys = [...new Set(["domain:" + host, "domain:" + bare, "domain:www." + bare])];
  const rows = await getSettings(env, keys);
  return rows[keys[0]] || rows[keys[1]] || rows[keys[2]] || null;
}
