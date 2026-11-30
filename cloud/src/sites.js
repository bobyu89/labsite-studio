// Public host: serves each site's *published* version, read-only. It shares
// D1 and R2 with the editor; its only write is the anonymous page-view
// counter (countView: one number per site, day and page, no cookies).
//   <slug>.<SITE_DOMAIN>/path   when SITE_DOMAIN is set and matches the host
//   <host>/<slug>/path          otherwise (e.g. on workers.dev)
import { sitePlan, siteIdForHost } from "./plans.js";
import { getSite, loadTree, getCommit, blobStream } from "./repo.js";
import { contentType, isHtml } from "./mime.js";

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
const badge = (env) => {
  const to = String(env.STUDIO_URL || "").trim();
  const name = to ? `<a href="${to.replace(/"/g, "&quot;")}" rel="noopener" style="color:inherit;font-weight:600">LabSite</a>` : "<strong>LabSite</strong>";
  return `<div data-labsite-badge style="padding:10px 16px;text-align:center;font:13px/1.6 system-ui,-apple-system,'Noto Sans TC',sans-serif;color:#555;background:#f6f6f5;border-top:1px solid #e2e2e0">Made with ${name}</div>`;
};
const withBadge = (html, env) => (/<\/body>/i.test(html) ? html.replace(/<\/body>/i, (b) => badge(env) + b) : html + badge(env));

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

async function publishedTree(env, slug) {
  const site = await getSite(env, slug);
  if (!site || site.slug !== slug || !site.published_commit) return null;
  const commit = await getCommit(env, site.published_commit);
  const tree = await loadTree(env, commit.tree_id);
  tree.siteId = site.id;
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
  if (!link || link.revoked_at || link.expires_at < now) return null;
  const commit = await getCommit(env, link.commit_id || site.draft_commit);
  if (!commit || commit.site_id !== site.id) return null;
  return loadTree(env, commit.tree_id);
}

export async function serve(request, env, ctx) {
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  const url = new URL(request.url);
  const r = (await hostRoute(url, env)) || route(url, env);
  if (!r) return notFound("這裡沒有網站。");
  if (r.redirect) return Response.redirect(url.origin + r.redirect, 301);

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

  const etag = `"${entry.hash}"`;
  const headers = {
    "Content-Type": contentType(path),
    ETag: etag,
    "Cache-Control": isHtml(path) ? "public, max-age=0, must-revalidate" : "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
  };
  if (draft) {
    headers["Cache-Control"] = "no-store";
    headers["X-Robots-Tag"] = "noindex, nofollow";
    if (isHtml(path) && request.method === "GET") {
      const html = await new Response(await blobStream(env, entry.hash)).text();
      const marked = /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (b) => b + DRAFT_BAR) : DRAFT_BAR + html;
      return new Response(marked, { status, headers });
    }
  }
  if (status === 200 && request.method === "GET" && isHtml(path) && !draft) {
    const counting = countView(env, tree.siteId, path, request);
    if (counting) ctx?.waitUntil ? ctx.waitUntil(counting) : await counting;
  }
  // 免費版 pages carry the LabSite line (a different ETag, so a plan change shows at once).
  if (isHtml(path) && !draft && (await sitePlan(env, tree.siteId)).badge) {
    headers.ETag = `"${entry.hash}-b"`;
    if (status === 200 && request.headers.get("If-None-Match") === headers.ETag) return new Response(null, { status: 304, headers });
    if (request.method === "HEAD") return new Response(null, { status, headers });
    const stream = await blobStream(env, entry.hash);
    if (!stream) return new Response("內容遺失", { status: 500 });
    return new Response(withBadge(await new Response(stream).text(), env), { status, headers });
  }
  if (status === 200 && request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
  const body = request.method === "HEAD" ? null : await blobStream(env, entry.hash);
  if (request.method !== "HEAD" && !body) return new Response("內容遺失", { status: 500 });
  return new Response(body, { status, headers });
}

export default { fetch: serve };
