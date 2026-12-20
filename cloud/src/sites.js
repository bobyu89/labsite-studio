// Public host: serves each site's *published* version, read-only. It shares
// D1 and R2 with the editor; its only write is the anonymous page-view
// counter (countView: one number per site, day and page, no cookies).
//   <slug>.<SITE_DOMAIN>/path   when SITE_DOMAIN is set and matches the host
//   <host>/<slug>/path          otherwise (e.g. on workers.dev)
import { sitePlan, siteIdForHost } from "./plans.js";
import { visitorSettings, formHtml, askHtml, submitForm, answerVisitor, privacyUrl } from "./visitors.js";
import { hasFeature } from "../../src/site/plans.js";
import { RepoError, getSettings } from "./repo.js";
import { PUBLICATION_PAGE, MEMBERS_PAGE, PUB_DATA_FILE } from "../../src/site/platformSync.js";
import { getSite, loadTree, getCommit, blobStream } from "./repo.js";
import { contentType, isHtml } from "./mime.js";
import { serveFont, ownFonts, FONT_MARK } from "./fonts.js";

const notFound = (text = "找不到這個頁面。") =>
  new Response(
    `<!doctype html><meta charset="utf-8"><title>404</title><body style="font-family:system-ui;padding:3rem;color:#334">` +
      `<h1>404</h1><p>${text}</p></body>`,
    { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );

// A site's own domain (方案: Pro 起): the whole host is that site.
// Only looked up for hosts that are not the platform's own.
const PLATFORM_HOST = /(\.workers\.dev|^localhost|^127\.0\.0\.1|^\[::1\])$/;
export async function hostRoute(url, env) {
  const host = url.hostname.toLowerCase();
  const domain = String(env.SITE_DOMAIN || "").toLowerCase();
  if (PLATFORM_HOST.test(host) || (domain && (host === domain || host.endsWith("." + domain)))) return null;
  const id = await siteIdForHost(env, host);
  const site = id ? await getSite(env, id) : null;
  return site ? { slug: site.slug, path: url.pathname.slice(1), prefix: "/" } : null;
}

// 免費版: a line at the foot of every page, added as the page is served, so
// it goes away the moment the site's plan changes.
const badge = (env, lang = "zh") => {
  const to = String(env.STUDIO_URL || "").trim();
  const name = to ? `<a href="${to.replace(/"/g, "&quot;")}" rel="noopener" style="color:inherit;font-weight:600">LabSite</a>` : "<strong>LabSite</strong>";
  // The platform's 隱私權政策, for the visitor (legal.js on the editor host).
  const privacy = privacyUrl(env, lang);
  const policy = privacy ? ` <span aria-hidden="true">·</span> <a href="${attr(privacy)}" rel="noopener" style="color:inherit">${lang === "en" ? "Privacy" : "隱私權政策"}</a>` : "";
  return `<div data-labsite-badge style="padding:10px 16px;text-align:center;font:13px/1.6 system-ui,-apple-system,'Noto Sans TC',sans-serif;color:#555;background:#f6f6f5;border-top:1px solid #e2e2e0">Made with ${name}${policy}</div>`;
};

// 編輯這一頁: a browser that opened the site from the editor's 看網站
// (…?ls-edit=on) keeps a cookie for this site, and its pages get a button back
// to the editor at the same page. The cookie only decides whether the button
// shows; the editor still asks who you are. ?ls-edit=off takes it away.
const wantsEdit = (request) => /(?:^|;\s*)ls_edit=1(?:;|$)/.test(request.headers.get("Cookie") || "");
const attr = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
export function editBar(env, slug, path) {
  const studio = String(env.STUDIO_URL || "").trim().replace(/\/$/, "");
  if (!/^https?:\/\//.test(studio)) return "";
  const to = `${studio}/?edit=${encodeURIComponent(slug)}&page=${encodeURIComponent(path)}`;
  const base = "display:flex;align-items:center;min-height:44px;text-decoration:none;font:600 15px/1 system-ui,-apple-system,'Noto Sans TC',sans-serif";
  return (
    `<div data-labsite-edit style="position:fixed;left:16px;bottom:16px;z-index:2147483000;display:flex;border-radius:999px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.3)">` +
    `<a data-labsite-edit-go href="${attr(to)}" style="${base};padding:0 18px;background:#0d6557;color:#fff">編輯這一頁</a>` +
    `<a href="?ls-edit=off" title="不要在這個瀏覽器顯示這顆按鈕" aria-label="不要在這個瀏覽器顯示編輯按鈕" style="${base};padding:0 14px;background:#0a4f44;color:#fff">×</a></div>` +
    // Which block is on screen: the editor opens with that one selected.
    `<script>(function(){var a=document.querySelector("[data-labsite-edit-go]");if(!a)return;var h=a.href;a.addEventListener("click",function(){var s=document.querySelectorAll("body > section"),n=0,m=window.innerHeight/3;for(var i=0;i<s.length;i++){if(s[i].getBoundingClientRect().top<=m)n=i}a.href=h+"&sec="+n})})();</script>`
  );
}

export function route(url, env) {
  const host = url.hostname.toLowerCase();
  const domain = String(env.SITE_DOMAIN || "").toLowerCase();
  if (domain && host.endsWith("." + domain)) {
    return { slug: host.slice(0, -(domain.length + 1)), path: url.pathname.slice(1), prefix: "/" };
  }
  const m = url.pathname.match(/^\/([a-z0-9-]+)(\/.*)?$/);
  if (!m) return null;
  if (!m[2]) return { redirect: `/${m[1]}/${url.search}` };
  return { slug: m[1], path: m[2].slice(1), prefix: `/${m[1]}/` };
}

// A withdrawal can be recorded just before a sync is interrupted. Old previews, a restored
// draft and a public version that still needs manual review must not re-expose those records.
// `guarded`: withdrawals can reach this site at all (it is linked to the research platform,
// or still carries rules from an earlier link). Only then are the publication and member
// pages kept out of browser caches; every other site caches them like any page.
const cleared = new Map();
async function recordPolicy(env, tree) {
  const key = "platform-withdrawn:" + tree.siteId, link = "platform:" + tree.siteId;
  const settings = await getSettings(env, [key, link]);
  const rules = settings[key];
  if (!rules) return { serve: true, guarded: !!settings[link] };
  const version = tree.siteId + ":" + tree.version;
  if (cleared.get(version) === rules) return { serve: true, guarded: true };
  try {
    const { assertPublishable } = await import("./platform-privacy.js");
    await assertPublishable(env, tree, rules);
    if (cleared.size >= 32) cleared.delete(cleared.keys().next().value);
    cleared.set(version,rules);
    return { serve: true, guarded: true };
  } catch {
    return { serve: false, guarded: true };
  }
}

async function publishedTree(env, slug) {
  const site = await getSite(env, slug);
  if (!site || site.slug !== slug || !site.published_commit) return null;
  const commit = await getCommit(env, site.published_commit);
  const tree = await loadTree(env, commit.tree_id);
  tree.siteId = site.id;
  tree.version = commit.tree_id;
  tree.siteName = site.name;
  return tree;
}

// Robots, link previews and uptime checks are not visitors.
const NOT_A_VISITOR = /bot|crawl|spider|slurp|preview|monitor|facebookexternalhit|curl|wget|python|httpclient|headless|lighthouse/i;
export const viewDay = (now = Date.now()) => new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);

export function countView(env, siteId, path, request, now = Date.now()) {
  if (NOT_A_VISITOR.test(request.headers.get("User-Agent") || "") || request.headers.get("Purpose") === "prefetch") return null;
  return env.DB.prepare(
    "INSERT INTO page_views (site_id, day, path, views) VALUES (?, ?, ?, 1) ON CONFLICT(site_id, day, path) DO UPDATE SET views = views + 1",
  )
    .bind(siteId, viewDay(now), path)
    .run()
    .catch(() => null);
}

// 草稿分享連結: /<slug>/_draft/<token>/<path> shows the site's saved draft
// (or the version the link was made for) while the link is valid. Marked as
// a preview on every page, never indexed, never counted as a visit.
const DRAFT = /^_draft\/([A-Za-z0-9_-]{20,64})\/(.*)$/;
const DRAFT_BAR =
  '<div role="note" style="position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:2147483647;background:#1f1d1a;color:#fff;padding:9px 18px;border-radius:999px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25)">草稿預覽・還沒發布，只有拿到這條連結的人看得到 · Draft preview</div>';

async function draftTree(env, slug, token, now = Date.now()) {
  const site = await getSite(env, slug);
  if (!site || site.slug !== slug) return null;
  const link = await env.DB.prepare("SELECT * FROM preview_links WHERE token = ? AND site_id = ?").bind(token, site.id).first();
  if (!link || link.revoked_at != null || link.expires_at <= now) return null;
  const commit = await getCommit(env, link.commit_id || site.draft_commit);
  if (!commit || commit.site_id !== site.id) return null;
  const tree = await loadTree(env, commit.tree_id);
  tree.siteId = site.id;
  tree.version = commit.tree_id;
  return tree;
}

// 招生報名表 and 訪客問答: the only POSTs this host takes, from the site's own pages.
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
async function visitorPost(request, env, url, r, fetchImpl) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) return json({ error: "拒絕來自其他網站的請求。" }, 403);
  if (Number(request.headers.get("Content-Length") || 0) > 20_000) return json({ error: "內容太長。" }, 413);
  const site = await getSite(env, r.slug);
  if (!site || site.slug !== r.slug || !site.published_commit) return json({ error: "這個網站不存在或尚未發布。" }, 404);
  let body;
  try {
    body = JSON.parse((await request.text()).slice(0, 20_000));
  } catch {
    return json({ error: "格式不正確。" }, 400);
  }
  try {
    const plan = await sitePlan(env, site.id);
    return json(r.path === "_form" ? await submitForm(env, site, plan, body) : await answerVisitor(env, site, plan, body, fetchImpl));
  } catch (e) {
    if (e instanceof RepoError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "現在沒辦法處理，請稍後再試。" }, 500);
  }
}

// What is added to a page as it is served: the 免費版 line, the form on its
// page, the question window. → { html to put before </body>, form, tag for the ETag }
async function pageExtras(env, siteId, siteName, path, prefix) {
  const plan = await sitePlan(env, siteId);
  const needs = hasFeature(plan, "forms") || hasFeature(plan, "ask");
  const { form, ask } = needs ? await visitorSettings(env, siteId) : { form: { on: false }, ask: { on: false } };
  const lang = path.startsWith("en/") ? "en" : "zh";
  const zhPath = lang === "en" ? path.slice(3) : path;
  const showForm = form.on && hasFeature(plan, "forms") && zhPath === form.page;
  const showAsk = ask.on && hasFeature(plan, "ask");
  if (!plan.badge && !showForm && !showAsk) return null;
  const privacy = privacyUrl(env, lang);
  const formPart = showForm ? formHtml({ settings: form, siteName, lang, prefix, page: path, privacy }) : "";
  const tail = (showAsk ? askHtml({ settings: ask, lang, prefix, privacy }) : "") + (plan.badge ? badge(env, lang) : "");
  // The ETag changes with what is added and how it is worded.
  const mark = (plan.badge ? "b" : "") + (showForm ? "f" + (form.title + form.intro).length : "") + (showAsk ? "a" + ask.greeting.length : "");
  return { formPart, tail, mark };
}
// The form goes at the end of the page's main content; the rest before </body>.
function addExtras(html, x) {
  let out = html;
  if (x.formPart) {
    const at = out.search(/<\/main>(?![\s\S]*<\/main>)/i);
    const foot = at < 0 ? out.search(/<footer[\s>]/i) : -1;
    const where = at >= 0 ? at : foot >= 0 ? foot : out.search(/<\/body>/i);
    out = where >= 0 ? out.slice(0, where) + x.formPart + out.slice(where) : out + x.formPart;
  }
  if (x.tail) out = /<\/body>/i.test(out) ? out.replace(/<\/body>/i, (b) => x.tail + b) : out + x.tail;
  return out;
}

export async function serve(request, env, ctx, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (request.method === "POST") {
    const r = (await hostRoute(url, env)) || route(url, env);
    if (r && !r.redirect && (r.path === "_form" || r.path === "_ask")) return visitorPost(request, env, url, r, fetchImpl);
  }
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  const r = (await hostRoute(url, env)) || route(url, env);
  if (!r) return notFound("這裡沒有網站。");
  if (r.redirect) return Response.redirect(url.origin + r.redirect, 301);
  // 字型 (fonts.js): web fonts come from this host, not from the visitor's browser to Google.
  if (r.path.startsWith("_fonts/")) return serveFont(request, r.path.slice(7), ctx, fetchImpl);
  const base = r.prefix;
  const flag = url.searchParams.get("ls-edit");
  if (flag === "on" || flag === "off") {
    url.searchParams.delete("ls-edit");
    const cookie = `ls_edit=${flag === "on" ? 1 : ""}; Path=${r.prefix}; Max-Age=${flag === "on" ? 180 * 24 * 3600 : 0}; SameSite=Lax${url.protocol === "https:" ? "; Secure" : ""}`;
    // Back to the same page on this host: a path that starts with "//" would name another site.
    return new Response(null, { status: 302, headers: { Location: url.pathname.replace(/^\/{2,}/, "/") + url.search, "Set-Cookie": cookie, "Cache-Control": "no-store" } });
  }

  const draft = r.path.match(DRAFT);
  const tree = draft ? await draftTree(env, r.slug, draft[1]) : await publishedTree(env, r.slug);
  if (!tree) return notFound(draft ? "這個預覽連結已經過期或被收回了。" : "這個網站不存在或尚未發布。");
  if (draft) {
    r.path = draft[2];
    r.prefix += "_draft/" + draft[1] + "/";
  }

  let path;
  try {
    path = decodeURIComponent(r.path);
  } catch {
    return notFound();
  }
  if (path === "" || path.endsWith("/")) path += "index.html";
  // The editor's own files (section library) are not part of the website.
  if (path.startsWith("labsite/")) return notFound();
  let entry = tree.get(path);
  if (!entry && tree.has(path + "/index.html"))
    return Response.redirect(url.origin + r.prefix + r.path + "/" + url.search, 301);
  let status = 200;
  if (!entry && tree.has("404.html")) {
    entry = tree.get("404.html");
    path = "404.html";
    status = 404;
  }
  if (!entry) return notFound();

  const managed = PUBLICATION_PAGE.test(path) || MEMBERS_PAGE.test(path) || PUB_DATA_FILE.test(path);
  const records = draft || managed ? await recordPolicy(env, tree) : null;
  if (records && !records.serve) return notFound();
  const etag = `"${entry.hash}"`;
  const headers = {
    "Content-Type": contentType(path),
    ETag: etag,
    "Cache-Control": managed && records.guarded ? "no-store" : isHtml(path) ? "public, max-age=0, must-revalidate" : "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
  };
  if (draft) {
    headers["Cache-Control"] = "no-store";
    headers["X-Robots-Tag"] = "noindex, nofollow";
    headers["Referrer-Policy"] = "no-referrer";
    if (isHtml(path) && request.method === "GET") {
      const html = await new Response(await blobStream(env, entry.hash)).text();
      const marked = /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (b) => b + DRAFT_BAR) : DRAFT_BAR + html;
      return new Response(ownFonts(marked, base), { status, headers });
    }
  }
  // An editor looking at their own site (編輯這一頁) is not a visit.
  if (status === 200 && request.method === "GET" && isHtml(path) && !draft && !wantsEdit(request)) {
    const counting = countView(env, tree.siteId, path, request);
    if (counting) ctx?.waitUntil ? ctx.waitUntil(counting) : await counting;
  }
  // Pages that get something added as they are served (the 免費版 line, the
  // form, the question window): a different ETag, so a change shows at once.
  let extras = isHtml(path) && !draft ? await pageExtras(env, tree.siteId, tree.siteName, path, r.prefix) : null;
  const bar = isHtml(path) && !draft && wantsEdit(request) ? editBar(env, r.slug, path) : "";
  if (bar) {
    extras = { formPart: extras?.formPart || "", tail: (extras?.tail || "") + bar, mark: (extras?.mark || "") + "e" };
    headers["Cache-Control"] = "private, max-age=0, must-revalidate";
    headers.Vary = "Cookie";
  }
  // Pages and stylesheets are read as text on the way out: their Google Fonts
  // addresses become this site's own (fonts.js).
  const fonts = isHtml(path) || /\.css$/i.test(path);
  if (extras || fonts) {
    headers.ETag = `"${entry.hash}-${(extras?.mark || "") + (fonts ? FONT_MARK : "")}"`;
    if (status === 200 && request.headers.get("If-None-Match") === headers.ETag) return new Response(null, { status: 304, headers });
    if (request.method === "HEAD") return new Response(null, { status, headers });
    const stream = await blobStream(env, entry.hash);
    if (!stream) return new Response("內容遺失", { status: 500 });
    let text = await new Response(stream).text();
    if (extras) text = addExtras(text, extras);
    return new Response(fonts ? ownFonts(text, base) : text, { status, headers });
  }
  if (status === 200 && request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
  const body = request.method === "HEAD" ? null : await blobStream(env, entry.hash);
  if (request.method !== "HEAD" && !body) return new Response("內容遺失", { status: 500 });
  return new Response(body, { status, headers });
}

export default { fetch: serve };
