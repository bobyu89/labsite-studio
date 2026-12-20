// Private review of the public intake statements. The endpoint never opens
// the form inbox or mutates a draft, release, visitor setting or static file.
import { dec, sha256Hex } from "./bytes.js";
import { RepoError, resolveRef, getSettings, saveReleaseSetting, verifiedFiles } from "./repo.js";
import { cleanForm } from "./visitors.js";
import { isPagePath } from "../../src/site/source.js";
import { admissionReport, admissionSlots, taipeiDate } from "../../src/site/admissions.js";
import { intakeSummary, intakeIdentity, reviewInputError, reviewProblem } from "../../src/site/intakeReview.js";

const reviewKey = (id) => "intake-review:" + id;
// Public commits are immutable. Keep only a bounded set of small summaries
// per isolate. Confirmations always recheck the bytes before recording.
const cache = new Map();
async function publicSummary(env, site, verify = false) {
  const ref = site.published_commit;
  if (!ref) return null;
  const key = site.id + ":" + ref;
  if (!verify && cache.has(key)) return cache.get(key);
  const { tree } = await resolveRef(env, site, "published");
  const html = new Map([...tree].filter(([path]) => isPagePath(path)));
  const slots = [];
  for await (const { path, bytes } of verifiedFiles(env, html)) {
    const text = dec.decode(bytes);
    if (!/zone-band__desc|join__lead|data-ls-join/.test(text)) continue;
    await import("./dom.js");
    slots.push(...admissionSlots([{ path, html: text }]));
  }
  const summary = intakeSummary(admissionReport(slots));
  const content = intakeIdentity(summary);
  const result = { summary, signature: await sha256Hex(content) };
  if (content.length <= 32768) {
    if (cache.size >= 32) cache.delete(cache.keys().next().value);
    cache.set(key, result);
  }
  return result;
}

// Visitor settings are independent. An unreadable form cannot be reported
// as switched off and should not stop a teacher checking the public text.
function formStatus(raw) {
  try {
    const { on, page } = cleanForm(JSON.parse(raw || "null"));
    return { on, page };
  } catch {
    return null;
  }
}

function readReview(raw) {
  if (raw == null) return null;
  try {
    const review = JSON.parse(raw);
    if (typeof review?.id === "string" && review.id && Number.isFinite(review.at) &&
        typeof review.published === "string" && typeof review.by === "string" && typeof review.signature === "string" &&
        !reviewInputError(review, taipeiDate(new Date(review.at)))) return review;
  } catch {
    // Never treat an unreadable existing record as a new confirmation.
  }
  throw new RepoError(409, "核對紀錄讀取失敗，請聯絡網站管理員。");
}

function displayReview(record, current) {
  if (!record) return null;
  const { id, at, by, source, nextDate, published } = record;
  return { id, at, by, source, nextDate, published, matches: !!current && current.signature === record.signature };
}

export async function intakeStatus(env, site, { showForm = false } = {}) {
  const key = reviewKey(site.id);
  const formKey = "form:" + site.id;
  const [current, settings] = await Promise.all([
    publicSummary(env, site),
    getSettings(env, showForm ? [key, formKey] : [key]),
  ]);
  const review = displayReview(readReview(settings[key]), current);
  return {
    published: site.published_commit,
    live: current?.summary ?? null,
    review,
    form: showForm ? formStatus(settings[formKey]) : null,
  };
}

export async function confirmIntake(env, site, actor, body, now) {
  if (!site.published_commit || body?.published !== site.published_commit)
    throw new RepoError(409, "公開版本已改變，請重新讀取並核對。");
  const { source, nextDate } = body;
  const today = taipeiDate(new Date(now ?? Date.now()));
  const invalid = reviewInputError({ source, nextDate }, today);
  if (invalid) throw new RepoError(400, invalid);
  const key = reviewKey(site.id);
  const previous = (await getSettings(env, [key]))[key] ?? null;
  if (body.previous !== (readReview(previous)?.id ?? null))
    throw new RepoError(409, "核對紀錄已更新，請重新讀取後再確認。");
  const current = await publicSummary(env, site, true);
  // Reading a large site can cross midnight. Use the actual confirmation
  // time both for the private date and for the public application deadline.
  const at = now ?? Date.now();
  const day = taipeiDate(new Date(at));
  if (day !== today) {
    const changed = reviewInputError({ source, nextDate }, day);
    if (changed) throw new RepoError(400, changed);
  }
  const problem = reviewProblem(current.summary, day);
  if (problem) throw new RepoError(409, problem);
  const value = {
    id: crypto.randomUUID(), at, by: actor, published: site.published_commit, source, nextDate,
    signature: current.signature,
  };
  await saveReleaseSetting(env, site, {
    key, value, actor, previous, now: at, kind: "intake_review", eventCommit: site.published_commit,
    detail: nextDate ? "下次核對招生資訊 " + nextDate : "已核對公開招生資訊",
  });
  return displayReview(value, current);
}
