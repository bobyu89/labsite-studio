// 遠端修改: a teacher edits their site with one sentence from outside the
// editor (LINE, by way of the lab platform). The assistant's changes are
// applied here, saved as a draft with a preview link, and can be undone or
// published with a second message. Nothing here publishes on its own.
//
// Reached two ways: the editor's own API (/api/sites/:id/remote/*, api.js)
// and the service binding other Workers of this account use (entry.js).
//
// settings remote:<siteId> = { by, at, before, after, page, token, history }
//   before / after: the draft's version before and after the last remote
//   edit (還原 goes back to `before`, and only while the draft is still `after`);
//   token: short-lived preview of only the saved commit; approval is tied to both pointers and this teacher.
//   history: the last few messages, so "再短一點" has something to refer to.
import { RepoError, getSite, resolveRef, blobStream, commitChanges, restoreCommit, publish, diffTrees, roleOf, isAdmin, membershipsOf, logEvent, getSettings, setSetting, utf8 } from "./repo.js";
import { aiAssist, aiConfig, aiEnabledFor, pointsLeft, usableModels } from "./ai.js";
import { sitePlan } from "./plans.js";
import { labText } from "./lab.js";
import { createInvite, DEVICE_LINK_TTL } from "./sessions.js";
import { hasFeature } from "../../src/site/plans.js";
import { modelName } from "../../src/site/aiModels.js";
import { assistPoints } from "../../src/site/aiPoints.js";
import { isPagePath } from "../../src/site/source.js";
import { pageLabel } from "../../src/site/labels.js";
import { NAV_FILES, readNav, navPages } from "../../src/site/nav.js";
import { pairOf } from "../../src/site/page.js";
import { buildContext, resolveChanges } from "../../src/site/assistant.js";
import { pickPage, applyCards, remoteSummary } from "../../src/site/remoteEdit.js";

const SITE_DATA = "js/data.js";
const MAX_PAGES = 60;
const MAX_PAGE_BYTES = 600_000;
const HISTORY_FOR = 30 * 60 * 1000;
const publicUrl = (env, slug) => (env.SITE_URL_TEMPLATE ? env.SITE_URL_TEMPLATE.replace("{slug}", slug) : null);

const readState = async (env, siteId) => {
  const raw = (await getSettings(env, ["remote:" + siteId]))["remote:" + siteId];
  try {
    const s = JSON.parse(raw || "null");
    return s && typeof s === "object" ? s : {};
  } catch {
    return {};
  }
};
const saveState = (env, siteId, state, actor) => setSetting(env, "remote:" + siteId, JSON.stringify(state), actor);

const mustBeTeacher = async (env, site, email) => {
  const role = await roleOf(env, site, email);
  if (!role) throw new RepoError(403, "你沒有這個網站的編輯權限。");
  if (role !== "editor") throw new RepoError(403, "用訊息修改網站目前只開放給老師。學生和助理請到編輯器修改，再請老師發布。");
};

// The sites this person may edit by message: the ones they are a teacher of
// (membership, not the administrator's access to every site).
export async function remoteSites(env, email) {
  const out = [];
  for (const m of await membershipsOf(env, email)) {
    if (m.role === "contributor") continue;
    const site = await getSite(env, m.site_id);
    if (site) out.push({ id: site.id, slug: site.slug, name: site.name, url: publicUrl(env, site.slug), unpublished: !!site.draft_commit && site.draft_commit !== site.published_commit });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
}

const textOf = async (env, entry) => {
  if (!entry || entry.size > MAX_PAGE_BYTES) return null;
  const stream = await blobStream(env, entry.hash);
  return stream ? new Response(stream).text() : null;
};

// The preview link remote edits share: follows the draft, renewed when it ran out.
async function previewLink(env, site, commitId, email, now) {
  const base = publicUrl(env, site.slug);
  if (!base) return null;
  const token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await env.DB.prepare("INSERT INTO preview_links (token, site_id, commit_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(token, site.id, commitId, email, now, now + HISTORY_FOR).run();
  await logEvent(env, site.id, "preview_link", commitId, email, "30 分鐘（用訊息修改）", now);
  return { token, url: base + "_draft/" + token + "/" };
}

// The chat only approves the exact version this teacher saw. Even a change to an unrelated
// page, or another teacher's later message, requires a fresh review in the editor.
function currentMessage(state, site, email, now) {
  const approval = state.approval;
  return state.by === email && approval?.draft === site.draft_commit && approval.published === site.published_commit
    && approval.until > now;
}

// One sentence in → the draft changed (or a question back).
// → { text, reply, page, pageLabel, applied, skipped, previewUrl, commit, pending, points, remaining }
// deadlineMs: how long the caller can wait for the assistant (a chat reply has
// to go out in time); past it nothing is changed and the teacher is asked to
// send the message again.
export async function remoteEdit(env, site, { email, message, page = null }, { fetchImpl = (...a) => fetch(...a), now = Date.now(), deadlineMs = null } = {}) {
  await mustBeTeacher(env, site, email);
  const ask = String(message || "").trim();
  if (ask.length < 2) throw new RepoError(400, "請寫下想怎麼改。");
  const config = await aiConfig(env);
  if (!config.key) throw new RepoError(503, "AI 功能尚未設定（管理者需要在「AI 助手設定」放入 API 金鑰）。");
  if (!aiEnabledFor(config, site.id)) throw new RepoError(403, "管理者沒有為這個網站開啟 AI 功能。");
  const { plan, remaining } = await pointsLeft(env, site, config, await sitePlan(env, site.id));
  if (!site.draft_commit) throw new RepoError(400, "這個網站還沒有任何內容，請先到編輯器建立。");

  const { tree } = await resolveRef(env, site, "draft");
  const paths = [...tree.keys()].filter(isPagePath).sort().slice(0, MAX_PAGES);
  const texts = {};
  for (const path of paths) {
    const text = await textOf(env, tree.get(path));
    if (text !== null) texts[path] = text;
  }
  const pages = Object.keys(texts);
  if (!pages.some((p) => !p.startsWith("en/"))) throw new RepoError(400, "這個網站沒有可以修改的頁面。");
  const siteText = await textOf(env, tree.get(SITE_DATA));
  if (siteText !== null) texts[SITE_DATA] = siteText;

  // Page names as the menu has them (the editor's labelOf).
  let labels = new Map();
  for (const spec of NAV_FILES) {
    const text = spec.path === SITE_DATA ? siteText : await textOf(env, tree.get(spec.path));
    const nav = text !== null ? readNav(text, spec) : null;
    if (nav) {
      if (nav.ok) labels = new Map(navPages(nav).map((x) => [x.page, x]));
      break;
    }
  }
  const labelOf = (path) => {
    const x = labels.get(path.replace(/^en\//, ""));
    return (x ? (path.startsWith("en/") ? x.en || x.zh : x.zh) : "") || pageLabel(path);
  };

  const state = await readState(env, site.id);
  const wanted = page && texts[page] && !page.startsWith("en/") ? { page, why: "given" } : pickPage(ask, pages.map((path) => ({ path, label: labelOf(path), html: texts[path] })));
  const path = wanted.page;
  const pairPath = pairOf(path, pages);

  await import("./dom.js");
  const { context, index } = buildContext({ path, html: texts[path], pairPath, pairHtml: pairPath ? texts[pairPath] : null, siteText, pages, labelOf, selected: 0 });
  context.blocks = []; // new blocks are not offered from a message
  const history = state.by === email && now - (state.at || 0) < HISTORY_FOR && Array.isArray(state.history) ? state.history : [];
  const models = usableModels(config, plan.maxTier);
  const asking = aiAssist(env, { message: ask, history, context, remote: true }, fetchImpl, config.key, now, await labText(env, site), models, config.providerKeys, null);
  const wait = Number(deadlineMs);
  let timer;
  const result = await (Number.isFinite(wait) && wait > 0
    ? Promise.race([
        asking,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new RepoError(504, "助手這次想得比較久，還沒有改任何東西。請再傳一次；內容多的話，一次改一個地方會比較快。")), Math.min(Math.max(wait, 1000), 90_000));
        }),
      ])
    : asking
  ).finally(() => clearTimeout(timer));
  asking.catch(() => null); // answered too late: nothing waits for it any more
  const points = assistPoints(result.model, models);

  const cards = resolveChanges(result.changes, index, { siteText, labelOf });
  const out = applyCards(cards, texts, { dataPath: SITE_DATA });
  const files = Object.entries(out.texts).map(([p, text]) => ({ path: p, bytes: utf8(text) }));
  let commit = null;
  let applied = out.applied;
  let skipped = out.skipped;
  if (files.length) {
    try {
      const saved = await commitChanges(env, site.id, {
        files,
        base: Object.fromEntries(files.map((f) => [f.path, tree.get(f.path)?.hash ?? null])),
        author: email,
        expectedDraft: site.draft_commit,
        message: "用訊息修改「" + labelOf(path) + "」",
        now,
      });
      if (saved.noop) {
        skipped = [...applied.map((x) => ({ ...x, why: "草稿裡已經是這個內容。" })), ...skipped];
        applied = [];
      } else commit = saved.commit;
    } catch (e) {
      if (!(e instanceof RepoError) || e.status !== 409) throw e;
      // Someone saved the same file while the assistant was writing.
      skipped = [...applied.map((x) => ({ ...x, why: "有人剛好同時在編輯器改了同一頁，所以這次沒有保存。請再傳一次。" })), ...skipped];
      applied = [];
    }
  }
  await logEvent(env, site.id, "ai_assist", commit?.id ?? null, email, `〔${modelName(result.model, models)}〕[訊息] ${labelOf(path)}`, now, points);

  const fresh = await getSite(env, site.id);
  const editable = !!commit && fresh.draft_commit === commit.id && site.published_commit === fresh.published_commit;
  const ready = editable && !!site.published_commit && (site.draft_commit === site.published_commit ||
    (currentMessage(state,site,email,now) && state.approval.ready));
  const link = ready && hasFeature(plan, "preview") ? await previewLink(env, site, commit.id, email, now) : null;
  // Whatever else in the draft is not public yet goes out with 發布 too.
  let pending = 0;
  if (commit && fresh.published_commit) {
    const published = (await resolveRef(env, fresh, "published")).tree;
    const mine = new Set(files.map((f) => f.path));
    pending = diffTrees(published, tree).filter(([p]) => !mine.has(p)).length;
  }
  const reply = result.reply || "";
  const turn = [
    { role: "user", text: ask },
    { role: "assistant", text: [reply, ...applied.map((x) => `［${x.title}：已改到草稿］`), ...skipped.map((x) => `［${x.title}：沒有改，${x.why}］`)].filter(Boolean).join("\n") },
  ];
  await saveState(
    env,
    site.id,
    {
      ...(state.by === email ? state : {}),
      by: email,
      at: now,
      page: path,
      ...(commit ? { before: site.draft_commit, after: commit.id,
        approval: { draft: commit.id, published: site.published_commit, ready, until: now + HISTORY_FOR },
      } : {}),
      ...(link ? { token: link.token } : {}),
      history: [...history, ...turn].slice(-6),
    },
    email,
  );

  const summary = { reply, pageLabel: labelOf(path), applied: commit ? applied : [], skipped, previewUrl: link?.url || "" };
  let text = remoteSummary({ ...summary, reviewInEditor: !ready });
  if (link) text += "\n這個預覽固定在本次版本，30 分鐘內有效。請勿轉傳。";
  if (commit && pending && !ready) text += `\n\n注意：草稿裡另外還有 ${pending} 個檔案的修改還沒發布，請確認過這些內容後再從編輯器發布。`;
  else if (commit && !fresh.published_commit) text += "\n\n注意：第一次公開網站請在編輯器確認全站內容。";
  return { text, reply, page: path, pageLabel: summary.pageLabel, pickedBy: wanted.why, applied: summary.applied, skipped, previewUrl: summary.previewUrl, commit: commit?.id ?? null, pending, points, remaining: Math.max(0, remaining - points) };
}

// 還原: back to the draft as it was before the last remote edit, as long as
// nobody has changed the draft since.
export async function remoteUndo(env, site, { email }, { now = Date.now() } = {}) {
  await mustBeTeacher(env, site, email);
  const state = await readState(env, site.id);
  if (state.by !== email || !state.after || !state.before) return { ok: false, text: "沒有可以還原的修改（只能還原最近一次用訊息做的修改）。" };
  if (site.draft_commit !== state.after)
    return { ok: false, text: site.published_commit === state.after ? "那次修改已經發布了。要改回去，請直接告訴我要改成什麼，或到編輯器的「舊版本」還原。" : "草稿在那次修改之後又改過了，為了不蓋掉後來的內容，沒有還原。請到編輯器的「舊版本」處理。" };
  if (!currentMessage(state,site,email,now)) return { ok: false, text: "這次修改已過期或公開版本有變動，請到編輯器核對。" };
  const result = await restoreCommit(env, site.id, state.before, { author: email, now, expectedDraft:state.after });
  await saveState(env, site.id, { ...state, before: null, after: null, at: now, history: [],
    approval: { ...state.approval, draft:result.commit.id, until:now + HISTORY_FOR },
  }, email);
  return { ok: true, text: "已還原，草稿回到那次修改之前的樣子。", commit: result.commit?.id ?? null };
}

// 發布: the draft becomes the public site. → { ok, text, url, later? } where
// later is work to finish after answering (the GitHub backup).
export async function remotePublish(env, site, { email }, { now = Date.now(), backup = null } = {}) {
  await mustBeTeacher(env, site, email);
  if (!site.draft_commit) return { ok: false, text: "這個網站還沒有任何內容。" };
  if (site.draft_commit === site.published_commit) return { ok: false, text: "沒有還沒發布的修改，公開的網站已經是最新的。" };
  const state = await readState(env, site.id);
  if (!currentMessage(state,site,email,now) || !state.approval.ready)
    return { ok:false, text:"這份草稿還有其他修改、已更新或已超過確認時間。請到編輯器確認後發布。" };
  await publish(env, site.id, site.draft_commit, { actor: email, now, editor:email, expected:{draft:site.draft_commit,published:site.published_commit}, clearRequests:true });
  await saveState(env, site.id, { ...state, at: now, before:null, after:null, approval:null, history: [] }, email);
  const url = publicUrl(env, site.slug);
  return { ok: true, text: "已發布。" + (url ? "\n" + url : ""), url, later: backup ? backup(site.id) : null };
}

// 從研究室平台進入編輯器: the editor's address for this person, opening their
// site. For a teacher or member it carries a one-time sign-in (15 minutes,
// usable once). A platform administrator gets the plain address and signs in
// as usual: this channel never hands out administrator access.
export async function remoteLoginLink(env, { email, slug = null }, { now = Date.now() } = {}) {
  const studio = String(env.STUDIO_URL || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(studio)) throw new RepoError(503, "LabSite 還沒有設定編輯器的網址（STUDIO_URL）。");
  const sites = [];
  for (const m of await membershipsOf(env, email)) {
    const site = await getSite(env, m.site_id);
    if (site) sites.push({ slug: site.slug, name: site.name, role: m.role === "contributor" ? "contributor" : "editor" });
  }
  if (!sites.length) throw new RepoError(404, "這個帳號在 LabSite 沒有網站。");
  const open = sites.find((x) => x.slug === slug) || (sites.length === 1 ? sites[0] : null);
  const query = open ? "edit=" + encodeURIComponent(open.slug) : "";
  if (isAdmin(env, email)) return { url: studio + "/" + (query ? "?" + query : ""), signedIn: false, sites };
  const { token, expiresAt } = await createInvite(env, email, "lab-platform", now, DEVICE_LINK_TTL);
  return { url: studio + "/?invite=" + token + (query ? "&" + query : ""), signedIn: true, expiresAt, sites };
}
