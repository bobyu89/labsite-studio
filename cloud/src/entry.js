// 研究室平台的入口: how another Worker of this Cloudflare account (the lab
// platform and its LINE bot) asks LabSite to do something for a person.
//
// It is a named entrypoint of this Worker (`remote`, exported from api.js),
// reached only through a service binding:
//
//   services: [{ binding: "LABSITE", service: "labsite-studio-cloud", entrypoint: "remote" }]
//   const r = await env.LABSITE.fetch("https://labsite/edit", { method: "POST", body: JSON.stringify({ email, message }) })
//
// The public internet cannot reach it: requests from outside only ever go to
// the Worker's default export. So there is no password here, and the caller
// is trusted to say who it is acting for. THE CALLER MUST PASS THE EMAIL OF A
// PERSON IT HAS ITSELF IDENTIFIED (their Cloudflare Access sign-in, or a LINE
// account bound to them) and never an address someone typed. What that person
// may do is then decided here, by their role on the site.
//
// Every call is POST with a JSON body and answers JSON. Errors answer
// { error } with the HTTP status the editor's API would use.
//
//   /sites    { email }                          → { sites: [{ id, slug, name, url, unpublished }] }
//   /edit     { email, message, site?, page?, deadlineMs? }
//                                                → { text, applied, skipped, previewUrl, commit, … } (remote.js remoteEdit)
//   /undo     { email, site? }                   → { ok, text }
//   /publish  { email, site? }                   → { ok, text, url }
//   /login    { email, site? }                   → { url, signedIn, expiresAt?, sites }
//
// `site` is a slug or id; it may be left out when the person is a teacher of
// exactly one site. With several and none named, /edit, /undo and /publish
// answer 409 with { error, choose: [{ slug, name }] }.
// An administrator naming a site they are not a teacher of is refused (403):
// the editor lets them open every site, this entrance does not.
// `text` is ready to send back as a chat message.
import { RepoError, getSite, isAdmin } from "./repo.js";
import { remoteSites, remoteEdit, remoteUndo, remotePublish, remoteLoginLink } from "./remote.js";
import { backupToGitHub } from "./github.js";
import { recordError } from "./errlog.js";

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const cleanEmail = (v) => {
  const email = String(v || "").trim().toLowerCase();
  if (!/^[^\s@]{1,64}@[^\s@]{1,255}$/.test(email)) throw new RepoError(400, "沒有指定是哪一位（email）。");
  return email;
};

async function siteFor(env, email, wanted) {
  if (wanted) {
    const site = await getSite(env, String(wanted));
    if (!site) throw new RepoError(404, "找不到這個網站。");
    // An administrator can open every site in the editor. Through this
    // entrance a person only reaches the sites they are a teacher of, so one
    // identified account can never change another lab's site from a chat.
    if (isAdmin(env, email) && !(await remoteSites(env, email)).some((s) => s.id === site.id))
      throw new RepoError(403, "這個入口只能修改自己擔任老師的網站；其他網站請到編輯器。");
    return site;
  }
  const sites = await remoteSites(env, email);
  if (!sites.length) throw new RepoError(404, "這個帳號在 LabSite 沒有可以用訊息修改的網站。");
  if (sites.length > 1) throw new RepoError(409, "你有不只一個網站，請先說要改哪一個：" + sites.map((s) => s.name).join("、"), { choose: sites.map((s) => ({ slug: s.slug, name: s.name })) });
  return getSite(env, sites[0].id);
}

export function createRemote({ fetchImpl = (...a) => fetch(...a) } = {}) {
  const actions = {
    sites: async (env, body) => ({ sites: await remoteSites(env, cleanEmail(body.email)) }),
    edit: async (env, body) => {
      const email = cleanEmail(body.email);
      return remoteEdit(env, await siteFor(env, email, body.site), { email, message: body.message, page: body.page }, { fetchImpl, deadlineMs: body.deadlineMs });
    },
    undo: async (env, body) => {
      const email = cleanEmail(body.email);
      return remoteUndo(env, await siteFor(env, email, body.site), { email });
    },
    publish: async (env, body, ctx) => {
      const email = cleanEmail(body.email);
      const { later, ...result } = await remotePublish(env, await siteFor(env, email, body.site), { email }, { backup: (id) => backupToGitHub(env, id, fetchImpl) });
      if (later) {
        if (ctx?.waitUntil) ctx.waitUntil(later.catch(() => null));
        else await later.catch(() => null);
      }
      return result;
    },
    login: async (env, body) => remoteLoginLink(env, { email: cleanEmail(body.email), slug: body.site ? String(body.site) : null }),
  };
  return {
    async fetch(request, env, ctx) {
      const name = new URL(request.url).pathname.replace(/^\/+|\/+$/g, "");
      const action = Object.hasOwn(actions, name) ? actions[name] : null;
      if (!action) return json({ error: "沒有這個動作。" }, 404);
      if (request.method !== "POST") return json({ error: "請用 POST。" }, 405);
      let body = {};
      try {
        body = await request.json().catch(() => ({}));
        if (!body || typeof body !== "object") body = {};
        return json(await action(env, body, ctx));
      } catch (e) {
        const known = e instanceof RepoError;
        // 最近的錯誤: every 5xx is kept for the admin, as the editor's API does.
        if (!known || e.status >= 500) {
          console.error("remote", name, e);
          await recordError(env, { status: known ? e.status : 500, method: "POST", path: "remote/" + name, message: String(e?.message || e), detail: e?.detail, user: String(body.email || "") }).catch(() => null);
        }
        if (known) return json({ error: e.message, ...(e.extra || {}) }, e.status);
        return json({ error: "LabSite 發生錯誤，請稍後再試。" }, 500);
      }
    },
  };
}
