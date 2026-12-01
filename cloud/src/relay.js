// AI 轉送: every request to an AI service leaves from the United States.
//
// A Worker runs wherever the visitor's network reaches Cloudflare, and that can
// be a place the AI services refuse requests from (a 403 for those teachers
// only). [placement] in wrangler.api.toml asks for a region but is a hint: it
// was seen to stop applying after a deploy. A Durable Object created in a
// jurisdiction is a guarantee: it only ever runs inside that jurisdiction. So
// the request is handed to one small object in "us" and that object does the
// fetch. Nothing is stored in it.
//
// Without the binding (tests, the dev server, the public sites Worker) the
// request goes out directly, as before.
const AI_HOSTS = new Set(["api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com"]);
const WHERE = "https://relay.invalid/where";
const JURISDICTIONS = ["us", "eu"];

export class AiRelay {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }
  async fetch(request) {
    // Where am I? For the check after a deploy (api.js /api/where).
    if (request.url === WHERE) {
      const text = await fetch("https://www.cloudflare.com/cdn-cgi/trace").then((r) => r.text(), () => "");
      const pick = (k) => (text.match(new RegExp("^" + k + "=(.*)$", "m")) || [])[1] || "";
      return Response.json({ colo: pick("colo"), loc: pick("loc"), jurisdiction: this.state.id?.jurisdiction || "" });
    }
    if (!AI_HOSTS.has(new URL(request.url).hostname)) return new Response("not an AI service", { status: 400 });
    return fetch(request);
  }
}

// The one object that forwards, in a jurisdiction. A runtime that does not know
// a jurisdiction says so either here or only when the object is first called
// (the local runtime does the latter), so both places move on to the next.
function stubIn(env, j) {
  const ns = env?.AI_RELAY;
  if (!ns || typeof ns.jurisdiction !== "function") return null;
  try {
    const sub = ns.jurisdiction(j);
    return sub.get(sub.idFromName("ai"));
  } catch {
    return null;
  }
}
const noJurisdiction = (e) => /jurisdiction/i.test(String(e?.message || e));
// Which jurisdiction worked last, so a refused one is not tried on every request.
let known = 0;

// Calls the relay. → the Response, or null when no jurisdiction is available here.
async function throughRelay(env, input, init) {
  for (let k = known; k < JURISDICTIONS.length; k++) {
    const relay = stubIn(env, JURISDICTIONS[k]);
    if (!relay) continue;
    try {
      const res = await relay.fetch(input, init);
      known = k;
      return res;
    } catch (e) {
      if (!noJurisdiction(e)) throw e;
    }
  }
  return null;
}

// fetchImpl for the AI SDK and the other providers: AI hosts go through the
// relay; anything else, and everything when there is no relay, goes direct.
export function viaRelay(env, fetchImpl) {
  if (!env?.AI_RELAY || typeof env.AI_RELAY.jurisdiction !== "function") return fetchImpl;
  return async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || String(input);
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      host = "";
    }
    if (!AI_HOSTS.has(host)) return fetchImpl(input, init);
    try {
      const res = await throughRelay(env, input, init);
      if (res) return res;
    } catch (e) {
      // The relay itself failed (not the AI service): better a direct try than no answer.
      console.error("ai relay", e?.message || e);
    }
    return fetchImpl(input, init);
  };
}

// → { colo, loc, jurisdiction } of the relay, or null when there is none here.
export async function relayWhere(env) {
  if (!env?.AI_RELAY) return null;
  try {
    const res = await throughRelay(env, WHERE);
    return res ? await res.json() : null;
  } catch {
    return null;
  }
}
