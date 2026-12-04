// 字型: the public host serves web fonts itself.
//
// A page that links fonts.googleapis.com makes every visitor's browser call
// Google, which hands Google the visitor's IP address (in Germany this was
// ruled unlawful without consent). So pages and stylesheets are rewritten as
// they are served: the Google Fonts address becomes <site>/_fonts/…, and this
// Worker fetches the stylesheet and the font files from Google on its own
// behalf. The request to Google carries nothing of the visitor: fresh headers,
// no cookies, no referrer, and (per Cloudflare's documentation on Worker
// subrequests) no client IP unless the original headers are forwarded.
//
//   <site>/_fonts/css2?family=…      the stylesheet, its font addresses made relative
//   <site>/_fonts/s/<font>/<v>/<file>   one font file
//
// Only these two shapes are fetched, so this is not an open proxy.
const CSS_HOST = "https://fonts.googleapis.com/";
const FILE_HOST = "https://fonts.gstatic.com/";
// Google chooses the format by browser: a current one gets woff2 in small
// unicode-range slices, which every browser of the last several years reads.
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FONT_FILE = /^s\/[\w-]+\/v\d+\/[\w.-]+\.(woff2|woff|ttf|otf)$/;
const FILE_TYPE = { woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf", otf: "font/otf" };
const PARAMS = new Set(["family", "display", "subset"]);

// Part of the ETag of every page and stylesheet, so a change here shows at once.
export const FONT_MARK = "g1";

const hint = (tag) => /\brel\s*=\s*["']?(?:preconnect|dns-prefetch)\b/i.test(tag) && /fonts\.(?:googleapis|gstatic)\.com/i.test(tag);

// A page or stylesheet as it leaves this host: Google Fonts addresses point at
// this site, and the hints that would open a connection to Google are dropped.
export function ownFonts(text, prefix) {
  if (!text.includes("fonts.g")) return text;
  return text
    .replace(/<link\b[^>]*>[ \t]*\r?\n?/gi, (tag) => (hint(tag) ? "" : tag))
    .replace(/https:\/\/fonts\.googleapis\.com\/(css2?)\?/g, (_, api) => prefix + "_fonts/" + api + "?");
}

const plain = (text, status) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

// → the upstream address for what was asked, or null.
function upstreamOf(sub, search) {
  if (sub === "css2" || sub === "css") {
    const q = new URLSearchParams();
    let families = 0;
    for (const [k, v] of new URLSearchParams(search)) {
      if (!PARAMS.has(k) || v.length > 300) continue;
      if (k === "family" && ++families > 12) return null;
      q.append(k, v);
    }
    return families ? { url: CSS_HOST + sub + "?" + q, css: true, key: sub + "?" + q } : null;
  }
  if (FONT_FILE.test(sub)) return { url: FILE_HOST + sub, css: false, key: sub };
  return null;
}

export async function serveFont(request, sub, ctx, fetchImpl = fetch) {
  const url = new URL(request.url);
  const want = upstreamOf(sub, url.search);
  if (!want) return plain("Not found", 404);
  // The same answer for every site on this host, kept at the edge where a cache exists.
  const cache = globalThis.caches?.default || null;
  const cacheKey = new Request(url.origin + "/_labsite-fonts/" + want.key);
  const hit = cache ? await cache.match(cacheKey).catch(() => null) : null;
  if (hit) return request.method === "HEAD" ? new Response(null, hit) : hit;

  let res;
  try {
    // Nothing of the visitor goes along: these are the only headers sent.
    res = await fetchImpl(want.url, { headers: { "User-Agent": UA, Accept: want.css ? "text/css,*/*;q=0.1" : "*/*" }, redirect: "follow" });
  } catch {
    return plain("Fonts are unavailable right now.", 502);
  }
  if (!res.ok) return plain("Fonts are unavailable right now.", res.status === 400 || res.status === 404 ? 404 : 502);

  let out;
  if (want.css) {
    // Font addresses become relative to this stylesheet: <site>/_fonts/s/…
    const css = (await res.text()).replaceAll(FILE_HOST, "");
    if (/https?:\/\//i.test(css.replace(/\/\*[\s\S]*?\*\//g, ""))) return plain("Fonts are unavailable right now.", 502);
    out = new Response(css, { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" } });
  } else {
    const ext = sub.slice(sub.lastIndexOf(".") + 1);
    out = new Response(res.body, { headers: { "Content-Type": FILE_TYPE[ext], "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
  }
  if (cache && request.method === "GET") {
    const put = cache.put(cacheKey, out.clone()).catch(() => null);
    ctx?.waitUntil ? ctx.waitUntil(put) : await put;
  }
  return request.method === "HEAD" ? new Response(null, out) : out;
}
