// 新論文自動上架: once a week the server looks at the ORCID record a site
// saved (一次匯入 › ORCID), finds papers that are not on the publication pages
// yet, and has the AI draft a short news item for each. Nothing is added to
// the site here: the editor shows the list (NewPapers.jsx) and the teacher
// adds the papers and the news with a click, then publishes.
//
// settings papers:<siteId> = { checkedAt, orcid, items: [{ key, title, doi, year, journal, news: { zh, en } }], dismissed: [keys] }
import { getSettings, setSetting, getSite, resolveRef, blobStream, logEvent } from "./repo.js";
import { lookupOrcid } from "./lookup.js";
import { siteIndex, isListed, newestFirst } from "../../src/site/bibImport.js";
import { aiConfig, aiEnabledFor, pointsLeft } from "./ai.js";
import { aiPaperNews } from "./aiExtras.js";
import { planRecords, resolvePlan } from "./plans.js";
import { hasFeature } from "../../src/site/plans.js";
import { FEATURE_POINTS } from "../../src/site/aiPoints.js";
import { profileText, cleanProfile } from "../../src/site/labProfile.js";

export const PAPERS_EVERY = 7 * 24 * 3600 * 1000;
const PUBLICATION_PAGE = /(^|\/)(publications?|conferences?|papers?|pubs)\.html?$/i;
export const paperKey = (w) => String(w.doi || w.title || "").toLowerCase().slice(0, 200);

const read = async (env, siteId) => {
  const raw = (await getSettings(env, ["papers:" + siteId]))["papers:" + siteId];
  try {
    const r = JSON.parse(raw || "null");
    return r && typeof r === "object" ? { items: [], dismissed: [], ...r } : { items: [], dismissed: [] };
  } catch {
    return { items: [], dismissed: [] };
  }
};
const save = (env, siteId, record) => setSetting(env, "papers:" + siteId, JSON.stringify(record), "papers");

export const papersView = async (env, siteId) => {
  const r = await read(env, siteId);
  return { orcid: r.orcid || null, checkedAt: r.checkedAt || null, items: r.items };
};

// The text of the site's publication pages (draft: what the teacher is working on).
async function publicationTexts(env, site) {
  const { tree } = await resolveRef(env, site, "draft");
  const texts = [];
  for (const [path, entry] of tree) {
    if (!PUBLICATION_PAGE.test(path)) continue;
    const stream = await blobStream(env, entry.hash);
    if (stream) texts.push(await new Response(stream).text());
  }
  return texts;
}

// Looks at ORCID now. → the stored record's view, or null when the site has no ORCID saved.
// Papers from this year and last only: a first check must not list a whole career.
export async function checkPapers(env, site, plan, fetchImpl, now = Date.now()) {
  const orcid = (await getSettings(env, ["orcid:" + site.id]))["orcid:" + site.id];
  if (!orcid) return null;
  const old = await read(env, site.id);
  const { works } = await lookupOrcid(orcid, fetchImpl);
  const index = siteIndex(await publicationTexts(env, site));
  const thisYear = new Date(now + 8 * 3600 * 1000).getUTCFullYear();
  const dismissed = new Set(old.dismissed || []);
  const fresh = newestFirst(works.filter((w) => w.year >= thisYear - 1 && !isListed({ doi: w.doi, title: w.title }, index) && !dismissed.has(paperKey(w)))).slice(0, 5);
  const had = new Map((old.items || []).map((x) => [x.key, x]));
  const items = fresh.map((w) => ({ key: paperKey(w), title: w.title, doi: w.doi || "", year: w.year || null, journal: w.journal || "", news: had.get(paperKey(w))?.news || null }));

  // News drafts for the papers that have none yet — when the site has AI and points left.
  const need = items.filter((x) => !x.news?.zh);
  if (need.length) {
    try {
      const config = await aiConfig(env);
      if (aiEnabledFor(config, site.id)) {
        await pointsLeft(env, site, config, plan);
        const lab = profileText(cleanProfile(JSON.parse((await getSettings(env, ["lab:" + site.id]))["lab:" + site.id] || "{}")), { name: site.name });
        const drafts = await aiPaperNews(env, need, fetchImpl, config.key, lab);
        need.forEach((x, i) => (x.news = drafts[i]?.zh ? drafts[i] : null));
        await logEvent(env, site.id, "ai_papers", null, "papers", `${need.length} 篇新論文`, now, FEATURE_POINTS.ai_papers);
      }
    } catch {
      /* no drafts this time: the papers are still listed, the teacher writes the news */
    }
  }
  const record = { checkedAt: now, orcid, items, dismissed: [...dismissed].slice(-300) };
  await save(env, site.id, record);
  return { orcid, checkedAt: now, items };
}

// The teacher is done with these (added, or not wanted): they are not listed again.
export async function dismissPapers(env, siteId, keys) {
  const r = await read(env, siteId);
  const gone = new Set((Array.isArray(keys) ? keys : []).map((k) => String(k).toLowerCase().slice(0, 200)));
  const record = { ...r, items: r.items.filter((x) => !gone.has(x.key)), dismissed: [...new Set([...(r.dismissed || []), ...gone])].slice(-300) };
  await save(env, siteId, record);
  return { orcid: record.orcid || null, checkedAt: record.checkedAt || null, items: record.items };
}

// The hourly job: sites with an ORCID saved, whose plan has the feature, not
// checked for a week — a few per run.
export async function checkAllPapers(env, fetchImpl = fetch, now = Date.now(), max = 4) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key LIKE 'orcid:%'").all();
  const records = await planRecords(env);
  const done = [];
  for (const row of results) {
    if (done.length >= max) break;
    const siteId = row.key.slice(6);
    if (!row.value) continue;
    const plan = resolvePlan(records, siteId, now);
    if (!hasFeature(plan, "papers")) continue;
    const old = await read(env, siteId);
    if (old.checkedAt && now - old.checkedAt < PAPERS_EVERY) continue;
    const site = await getSite(env, siteId);
    if (!site) continue;
    try {
      const r = await checkPapers(env, site, plan, fetchImpl, now);
      done.push({ site: site.slug, found: r?.items.length || 0 });
    } catch (e) {
      // ORCID down or the record gone: try again next week, not every hour.
      await save(env, siteId, { ...old, checkedAt: now });
      done.push({ site: site.slug, error: String(e.message || e) });
    }
  }
  return done;
}
