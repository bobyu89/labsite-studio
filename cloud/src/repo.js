// A small git: content-addressed blobs in R2, trees and commits in D1, and two
// pointers per site (draft, published). Every save is a commit on top of the
// current draft; publishing moves the published pointer; restoring makes a new
// commit whose tree is an older one, so history is never rewritten.
//
// Concurrency: a save names, per file, the hash it started from. If the draft
// has a different hash for that file now, the save is refused and the paths
// are reported. Saves touching different files merge naturally. The pointer
// move is a compare-and-swap (UPDATE … WHERE draft_commit IS <head we read>),
// retried when another save slipped in between.
import { enc, sha256Hex, randomId } from "./bytes.js";
import { blobStore } from "./blobs.js";

export class RepoError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/* -------------------------------------------------------------- paths */
export function cleanPath(path) {
  const p = String(path || "").replace(/\\/g, "/").replace(/^\.\//, "");
  const parts = p.split("/");
  if (
    !p ||
    p.startsWith("/") ||
    parts.some((s) => s === "" || s === "." || s === "..") ||
    /[\u0000-\u001f]/.test(p) ||
    p.length > 400
  )
    throw new RepoError(400, "不合法的檔案路徑：" + path);
  return p;
}

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const RESERVED = new Set(["api", "www", "studio", "admin", "assets", "static", "cdn", "mail"]);
export function cleanSlug(slug) {
  const s = String(slug || "").trim().toLowerCase();
  if (!SLUG_RE.test(s) || RESERVED.has(s))
    throw new RepoError(400, "網址代稱只能用小寫英文、數字與連字號，且不能是保留字：" + slug);
  return s;
}

/* -------------------------------------------------------------- blobs */
export async function putBlob(env, bytes) {
  const hash = await sha256Hex(bytes);
  const store = blobStore(env);
  if (!(await store.has(hash))) await store.put(hash, bytes);
  return { hash, size: bytes.byteLength };
}

export const getBlob = (env, hash) => blobStore(env).get(hash);
export const blobStream = (env, hash) => blobStore(env).stream(hash);

/* -------------------------------------------------------------- trees */
// Trees are immutable, so a per-isolate cache is always correct.
const treeCache = new Map();
const TREE_CACHE_MAX = 64;

export async function saveTree(env, map) {
  const entries = [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, e]) => [path, e.hash, e.size]);
  const json = JSON.stringify(entries);
  const id = await sha256Hex(json);
  await env.DB.prepare("INSERT OR IGNORE INTO trees (id, entries) VALUES (?, ?)").bind(id, json).run();
  return id;
}

export async function loadTree(env, id) {
  if (!id) return new Map();
  if (treeCache.has(id)) return new Map(treeCache.get(id));
  const row = await env.DB.prepare("SELECT entries FROM trees WHERE id = ?").bind(id).first();
  if (!row) throw new RepoError(500, "找不到版本資料 " + id.slice(0, 7));
  if ((await sha256Hex(enc.encode(row.entries))) !== id) throw new RepoError(500, "版本清單校驗失敗，未變更網站。");
  const map = new Map(JSON.parse(row.entries).map(([path, hash, size]) => [path, { hash, size }]));
  if (treeCache.size >= TREE_CACHE_MAX) treeCache.delete(treeCache.keys().next().value);
  treeCache.set(id, map);
  return new Map(map);
}

export function diffTrees(from, to) {
  const changed = [];
  for (const [path, e] of to) {
    const old = from.get(path);
    if (!old) changed.push([path, "added"]);
    else if (old.hash !== e.hash) changed.push([path, "modified"]);
  }
  for (const path of from.keys()) if (!to.has(path)) changed.push([path, "deleted"]);
  return changed.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/* ------------------------------------------------------ sites/commits */
const parseCommit = (row) => row && { ...row, changed: JSON.parse(row.changed || "[]") };

export async function getSite(env, idOrSlug) {
  return env.DB.prepare("SELECT * FROM sites WHERE id = ? OR slug = ?").bind(idOrSlug, idOrSlug).first();
}

export async function getCommit(env, id) {
  if (!id) return null;
  return parseCommit(await env.DB.prepare("SELECT * FROM commits WHERE id = ?").bind(id).first());
}

export async function commitTree(env, siteId, commitId) {
  const commit = await getCommit(env, commitId);
  if (!commit || commit.site_id !== siteId) throw new RepoError(404, "找不到這個版本。");
  return { commit, tree: await loadTree(env, commit.tree_id) };
}

// Resolves "draft", "published" or a commit id to { commit, tree }.
export async function resolveRef(env, site, ref = "draft") {
  const id = ref === "draft" ? site.draft_commit : ref === "published" ? site.published_commit : ref;
  if (!id) return { commit: null, tree: new Map() };
  return commitTree(env, site.id, id);
}

// How long one run of autosaves keeps replacing itself before a new history entry starts.
export const AUTOSAVE_RUN_MS = 2 * 3600 * 1000;

// Moves the draft forward. `build(tree, head)` returns the new tree (a Map)
// or throws; it is re-run against the fresh head if another save won the race.
//
// An autosave (`auto`) on top of the same person's earlier autosave replaces
// it: the new version takes that one's parent, and the replaced row is
// removed once the draft has moved. A version that is published or already
// backed up to GitHub is never replaced.
async function advanceDraft(env, siteId, { author, message, now, auto = false, expectedDraft, platformSync }, build) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const site = await getSite(env, siteId);
    if (!site) throw new RepoError(404, "找不到這個網站。");
    const head = site.draft_commit;
    if (expectedDraft !== undefined && head !== expectedDraft) throw newerVersion();
    const headCommit = head ? await getCommit(env, head) : null;
    const before = await loadTree(env, headCommit ? headCommit.tree_id : null);
    const after = await build(new Map(before), head);
    if (!diffTrees(before, after).length) return { commit: headCommit, changed: [], noop: true };
    const at = now ?? Date.now();
    const replace =
      auto &&
      !!headCommit &&
      headCommit.auto_since != null &&
      headCommit.author === author &&
      head !== site.published_commit &&
      head !== site.backup_commit &&
      at - headCommit.auto_since < AUTOSAVE_RUN_MS &&
      // Published once and since rolled back: the publish log still points at it.
      !(await env.DB.prepare("SELECT 1 AS used FROM events WHERE commit_id = ? LIMIT 1").bind(head).first());
    const parent = replace ? headCommit.parent_id : head;
    // What this version changes compared with the one before it in the history.
    const parentCommit = replace ? await getCommit(env, parent) : headCommit;
    const changed = replace ? diffTrees(await loadTree(env, parentCommit ? parentCommit.tree_id : null), after) : diffTrees(before, after);
    const treeId = await saveTree(env, after);
    const id = await sha256Hex(JSON.stringify([siteId, head, treeId, author, message, at, randomId()]));
    const statements = [
      env.DB.prepare(
        "INSERT INTO commits (id, site_id, parent_id, tree_id, author, message, changed, created_at, auto_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, siteId, parent, treeId, author, message, JSON.stringify(changed), at, auto ? (replace ? headCommit.auto_since : at) : null),
      platformSync
        ? env.DB.prepare(`UPDATE sites SET draft_commit=? WHERE id=? AND draft_commit IS ?
            AND (SELECT value FROM settings WHERE key=?)=?`)
          .bind(id, siteId, head, platformSync.lease.key, platformSync.lease.token)
        : env.DB.prepare("UPDATE sites SET draft_commit = ? WHERE id = ? AND draft_commit IS ?").bind(id, siteId, head),
    ];
    // A new public-facing record must never land in the draft without the index needed to remove it.
    if (platformSync) statements.push(env.DB.prepare(`INSERT INTO settings(key,value,updated_at,updated_by)
      SELECT ?,?,?,? WHERE changes()=1
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
      .bind("platform-map:"+siteId,platformSync.map,at,author));
    if (replace)
      statements.push(
        env.DB.prepare(`DELETE FROM commits WHERE id = ? AND EXISTS (SELECT 1 FROM sites WHERE id = ? AND draft_commit = ?
          AND published_commit IS NOT commits.id AND backup_commit IS NOT commits.id)
          AND NOT EXISTS (SELECT 1 FROM events WHERE commit_id = commits.id)`).bind(head, siteId, id),
      );
    const [, update] = await env.DB.batch(statements);
    if (update.meta.changes === 1) return { commit: await getCommit(env, id), changed, noop: false };
    if (platformSync) throw newerVersion();
  }
  throw new RepoError(503, "目前太多人同時保存，請再試一次。");
}

// files: [{ path, bytes } | { path, delete: true }]
// base:  { [path]: hash | null } — what the editor loaded; null means "did not exist".
export async function commitChanges(env, siteId, { files, base = {}, author, message, now, auto = false, expectedDraft, platformSync }) {
  if (!Array.isArray(files) || !files.length) throw new RepoError(400, "沒有要保存的檔案。");
  const prepared = [];
  for (const f of files) {
    const path = cleanPath(f.path);
    if (f.delete) prepared.push({ path, delete: true });
    else prepared.push({ path, ...(await putBlob(env, f.bytes)) });
  }
  const expected = new Map(Object.entries(base).map(([p, h]) => [cleanPath(p), h ?? null]));
  return advanceDraft(env, siteId, { author, message, now, auto, expectedDraft, platformSync }, (tree) => {
    const conflicts = [];
    for (const f of prepared) {
      if (!expected.has(f.path)) continue;
      const current = tree.get(f.path)?.hash ?? null;
      // Someone else already wrote exactly what we are writing: not a conflict.
      if (current !== expected.get(f.path) && current !== (f.delete ? null : f.hash)) conflicts.push(f.path);
    }
    if (conflicts.length)
      throw new RepoError(409, "這些檔案已被其他人更新，請重新開啟後再改：" + conflicts.join("、"), { conflicts });
    for (const f of prepared) {
      if (f.delete) tree.delete(f.path);
      else tree.set(f.path, { hash: f.hash, size: f.size });
    }
    return tree;
  });
}

// A version beside the draft: `files` written over the tree of `parentId`
// (a version of this site), without moving the draft. 研究平台同步 uses it to
// publish only a privacy removal while the draft holds other work that is not
// ready to go live (platform.js). The draft keeps its own history; publishing
// it later replaces this version as usual.
export async function sideCommit(env, siteId, parentId, { files, author, message, now }) {
  const { tree } = await commitTree(env, siteId, parentId);
  const before = new Map(tree);
  for (const f of files) {
    const path = cleanPath(f.path);
    if (f.delete) tree.delete(path);
    else tree.set(path, await putBlob(env, f.bytes));
  }
  const changed = diffTrees(before, tree);
  if (!changed.length) return null;
  const treeId = await saveTree(env, tree);
  const at = now ?? Date.now();
  const id = await sha256Hex(JSON.stringify([siteId, parentId, treeId, author, message, at, randomId()]));
  await env.DB.prepare(
    "INSERT INTO commits (id, site_id, parent_id, tree_id, author, message, changed, created_at, auto_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)",
  )
    .bind(id, siteId, parentId, treeId, author, message, JSON.stringify(changed), at)
    .run();
  return getCommit(env, id);
}

const newerVersion = () => new RepoError(409, "版本已改變，請重新整理並確認最新內容。這次沒有變更網站。");
export const expectedVersion = (site) => ({ draft: site.draft_commit, published: site.published_commit });
export function checkVersion(site, expected) {
  if (expected !== undefined && (!expected || expected.draft !== site.draft_commit || expected.published !== site.published_commit)) throw newerVersion();
}

/** Versioned HTTP actions require the exact pair read from /pending.
 * Internal system jobs can pass their own freshly selected site to publish(). */
export function requireVersion(site, expected) {
  if (!expected?.draft) throw new RepoError(409, "請重新確認草稿與公開版本。這次沒有變更網站。");
  checkVersion(site, expected);
}

// Update review/scheduling state and write its event together. Never acknowledge a stale pointer,
// a replaced request or a withdrawn role. The value guard is optional for a brand new request.
export async function saveReleaseSetting(env, site, { key, value, previous, actor, kind, detail, editor = true, now = Date.now(), eventCommit = site.draft_commit }) {
  const guard = ["s.id = ?", "s.draft_commit IS ?", "s.published_commit IS ?"];
  const args = [site.id, site.draft_commit, site.published_commit];
  if (previous !== undefined) {
    guard.push("(SELECT value FROM settings WHERE key = ?) IS ?");
    args.push(key, previous);
  }
  if (!isAdmin(env, actor)) {
    guard.push(`EXISTS (SELECT 1 FROM members m WHERE m.site_id = s.id AND m.email = ?${editor ? " AND m.role = 'editor'" : ""})`);
    args.push(actor.toLowerCase());
  }
  const siteGuard = " FROM sites s WHERE " + guard.join(" AND ");
  const write = value === null
    ? env.DB.prepare("DELETE FROM settings WHERE key=? AND EXISTS (SELECT 1" + siteGuard + ")").bind(key, ...args)
    : env.DB.prepare("INSERT INTO settings (key,value,updated_at,updated_by) SELECT ?,?,?,?" + siteGuard +
      " ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by")
      .bind(key, JSON.stringify(value), now, actor, ...args);
  const [updated] = await env.DB.batch([write,
    env.DB.prepare("INSERT INTO events (site_id,kind,commit_id,actor,detail,created_at) SELECT ?,?,?,?,?,? WHERE changes()=1")
      .bind(site.id, kind, eventCommit, actor, detail ?? null, now),
  ]);
  if (updated.meta.changes !== 1) throw newerVersion();
}

// D1 sites store many small files. Check every referenced byte in bounded groups
// so a missing photo or truncated document never silently passes a release.
export async function* verifiedFiles(env, tree) {
  if (!tree.has("index.html")) throw new RepoError(409, "找不到首頁 index.html，未變更網站。請先補回首頁。");
  const store = blobStore(env);
  const items = [...tree];
  for (let start = 0; start < items.length;) {
    let end = start;
    let size = 0;
    while (end < items.length && end - start < 48 && size + items[end][1].size <= 2 * 1024 * 1024) {
      size += items[end++][1].size;
    }
    if (end === start) end++;
    const group = items.slice(start, end);
    const batch = store.group && group.length > 1 ? await store.group(group) : null;
    for (const [path, entry] of group) {
      const bytes = batch ? batch.get(entry.hash) : await store.get(entry.hash);
      if (!bytes || bytes.byteLength !== entry.size || (path === "index.html" && !bytes.length) ||
          (await sha256Hex(bytes)) !== entry.hash) {
        const file = path === "index.html" ? "首頁檔案" : "檔案「" + path + "」";
        throw new RepoError(409, file + "遺失、空白或校驗失敗，未變更網站。請先檢查備份。");
      }
      yield { path, bytes };
    }
    start = end;
  }
}

export async function checkContents(env, tree) {
  for await (const file of verifiedFiles(env, tree)) {
    // Discard each checked group before the next is read.
  }
}

export async function restoreCommit(env, siteId, commitId, { author, now, expectedDraft }) {
  const before = await getSite(env, siteId);
  if (!before) throw new RepoError(404, "找不到這個網站。");
  const { commit, tree } = await commitTree(env, siteId, commitId);
  await checkContents(env, tree);
  const result = await advanceDraft(
    env,
    siteId,
    { author, message: `還原到 ${commit.id.slice(0, 7)}（${commit.message}）`, now, expectedDraft: expectedDraft ?? before.draft_commit },
    () => tree,
  );
  await logEvent(env, siteId, "restore", result.commit?.id, author, commit.id, now);
  return result;
}

// Only the immediately preceding public tree is eligible. The client cannot
// specify a target commit or use someone else's confirmation. The same value
// is compared in the final write so a replacement or reuse cannot win a race.
export async function undoPublication(env, site, { editor, undoId, expected }) {
  requireVersion(site, expected);
  const key = "publish-undo:" + site.id;
  const raw = (await getSettings(env, [key]))[key];
  const receipt = JSON.parse(raw || "null");
  if (!undoId || receipt?.id !== undoId || receipt.by !== editor || !receipt.previous ||
      receipt.current !== site.published_commit || receipt.current !== site.draft_commit) {
    throw new RepoError(409, "無法撤回這次發布。請重新整理後核對最新版本。");
  }
  return publish(env, site.id, receipt.previous, { actor: editor, editor, expected, consumeUndo: raw });
}

export async function publish(env, siteId, commitId, { actor, now, expected, schedule, clearRequests = false, editor, offerUndo, consumeUndo }) {
  const site = await getSite(env, siteId);
  if (!site) throw new RepoError(404, "找不到這個網站。");
  const id = commitId || site.draft_commit;
  if (!id) throw new RepoError(400, "這個網站還沒有任何版本。");
  checkVersion(site, expected);
  const { tree } = await commitTree(env, siteId, id);
  await checkContents(env, tree);
  const privacyKey="platform-withdrawn:"+siteId;
  const privacy=(await getSettings(env,[privacyKey]))[privacyKey] ?? null;
  if (privacy) {
    const {assertPublishable}=await import("./platform-privacy.js");
    await assertPublishable(env,tree,privacy);
  }
  // Compare both pointers, approval, and current role in the write itself. The event and cleanup commit together.
  const guard = ["id = ?", "draft_commit IS ?", "published_commit IS ?", "EXISTS (SELECT 1 FROM commits c WHERE c.site_id = sites.id AND c.id = ?)"];
  guard.push("(SELECT value FROM settings WHERE key=?) IS ?");
  const args = [id, siteId, site.draft_commit, site.published_commit, id, privacyKey,privacy];
  const undoKey = "publish-undo:" + siteId;
  if (consumeUndo) {
    guard.push("EXISTS (SELECT 1 FROM settings WHERE key = ? AND value = ?)");
    args.push(undoKey, consumeUndo);
  }
  if (schedule !== undefined) {
    guard.push("EXISTS (SELECT 1 FROM settings WHERE key = ? AND value = ?)");
    args.push("schedule:" + siteId, schedule);
  }
  if (editor && !isAdmin(env,editor)) {
    guard.push("EXISTS (SELECT 1 FROM members m WHERE m.site_id = sites.id AND m.email = ? AND m.role = 'editor')");
    args.push(editor.toLowerCase());
  }
  const batch = [
    env.DB.prepare("UPDATE sites SET published_commit = ? WHERE " + guard.join(" AND ")).bind(...args),
    env.DB.prepare("INSERT INTO events(site_id,kind,commit_id,actor,created_at,detail) SELECT ?, 'publish', ?, ?, ?, ? WHERE changes() = 1")
      .bind(siteId, id, actor, now ?? Date.now(), consumeUndo ? "回到上一個公開版本" : null),
  ];
  // Put or invalidate the one-use receipt in the same transaction as the
  // publish event. The final DELETE may affect zero rows, so keep it last.
  if (offerUndo) {
    const receipt = { id: offerUndo, by: actor, previous: site.published_commit, current: id };
    batch.push(env.DB.prepare(`INSERT INTO settings(key,value,updated_at,updated_by)
      SELECT ?,?,?,? WHERE changes() = 1
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
      .bind(undoKey, JSON.stringify(receipt), now ?? Date.now(), actor));
  }
  const clear = clearRequests ? ["schedule:" + siteId, "review:" + siteId] : [];
  if (!offerUndo) clear.push(undoKey);
  if (clear.length) batch.push(env.DB.prepare("DELETE FROM settings WHERE changes() = 1 AND key IN (" + clear.map(() => "?").join(",") + ")")
    .bind(...clear));
  const [updated] = await env.DB.batch(batch);
  if (updated.meta.changes !== 1) throw newerVersion();
  return getSite(env, siteId);
}

export async function history(env, site, limit = 50) {
  const { results } = await env.DB.prepare(
    `WITH RECURSIVE chain(id, n) AS (
       SELECT ?, 0
       UNION ALL
       SELECT c.parent_id, chain.n + 1 FROM commits c JOIN chain ON c.id = chain.id
       WHERE c.parent_id IS NOT NULL AND chain.n + 1 < ?
     )
     SELECT commits.* FROM chain JOIN commits ON commits.id = chain.id ORDER BY chain.n`,
  )
    .bind(site.draft_commit, Math.min(Math.max(limit, 1), 200))
    .all();
  return results.map(parseCommit);
}

/* ------------------------------------------------------- create/import */
export async function createSite(env, { slug, name, files, author, message, githubRepo, githubBranch, now, live = true, source = null }) {
  const s = cleanSlug(slug);
  if (await getSite(env, s)) throw new RepoError(409, "這個網址代稱已經有人使用：" + s);
  const id = randomId(6);
  const at = now ?? Date.now();
  await env.DB.prepare(
    "INSERT INTO sites (id, slug, name, github_repo, github_branch, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(id, s, String(name || s).slice(0, 80), githubRepo || null, githubBranch || null, at)
    .run();
  const { commit } = await commitChanges(env, id, { files, author, message, now: at });
  // An import establishes a source baseline only. Private backup needs separate verification.
  await env.DB.prepare(
    "UPDATE sites SET published_commit = ?, backup_commit = ?, backup_status = ?, backup_at = ? WHERE id = ?",
  )
    .bind(live ? commit.id : null, githubRepo ? commit.id : null, githubRepo ? "pending" : null, null, id)
    .run();
  await logEvent(env, id, "import", commit.id, author, source || githubRepo || null, at);
  return getSite(env, id);
}

/* ------------------------------------------------------------- members */
export const isAdmin = (env, email) =>
  String(env.ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(String(email || "").toLowerCase());

export async function canEdit(env, site, email) {
  if (isAdmin(env, email)) return true;
  const row = await env.DB.prepare("SELECT 1 AS ok FROM members WHERE site_id = ? AND email = ?")
    .bind(site.id, String(email).toLowerCase())
    .first();
  return !!row;
}

// "editor" (老師: may publish) or "contributor" (學生、助理: saves drafts,
// asks a teacher to publish); null for someone who is not a member.
// Admins are editors everywhere.
export const ROLES = ["editor", "contributor"];
export async function roleOf(env, site, email) {
  if (isAdmin(env, email)) return "editor";
  const row = await env.DB.prepare("SELECT role FROM members WHERE site_id = ? AND email = ?")
    .bind(site.id, String(email).toLowerCase())
    .first();
  return row && ROLES.includes(row.role) ? row.role : null;
}

export async function sitesFor(env, email) {
  const q = isAdmin(env, email)
    ? env.DB.prepare("SELECT *, 'editor' AS role FROM sites ORDER BY name")
    : env.DB.prepare(
        "SELECT sites.*, members.role AS role FROM sites JOIN members ON members.site_id = sites.id WHERE members.email = ? ORDER BY sites.name",
      ).bind(String(email).toLowerCase());
  return (await q.all()).results;
}

export async function setMemberRole(env, siteId, email, role, actor, now) {
  if (!ROLES.includes(role)) throw new RepoError(400, "不認得這個身分。");
  const e = String(email || "").trim().toLowerCase();
  const r = await env.DB.prepare("UPDATE members SET role = ? WHERE site_id = ? AND email = ?").bind(role, siteId, e).run();
  if (!r.meta?.changes) throw new RepoError(404, "這個人還不是網站成員。");
  await logEvent(env, siteId, "member_role", null, actor, e + " → " + role, now);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export async function addMember(env, siteId, email, actor, now) {
  const e = String(email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new RepoError(400, "Email 格式不正確：" + email);
  await env.DB.prepare("INSERT OR IGNORE INTO members (site_id, email, role, added_at) VALUES (?, ?, 'editor', ?)")
    .bind(siteId, e, now ?? Date.now())
    .run();
  await logEvent(env, siteId, "member_add", null, actor, e, now);
}

export async function removeMember(env, siteId, email, actor, now) {
  const e = String(email || "").trim().toLowerCase();
  await env.DB.prepare("DELETE FROM members WHERE site_id = ? AND email = ?").bind(siteId, e).run();
  await logEvent(env, siteId, "member_remove", null, actor, e, now);
}

// Every site an email belongs to: [{ site_id, role }].
export async function membershipsOf(env, email) {
  return (await env.DB.prepare("SELECT site_id, role FROM members WHERE email = ?").bind(String(email || "").trim().toLowerCase()).all()).results;
}

export async function membersOf(env, siteId) {
  return (await env.DB.prepare("SELECT email, role, added_at FROM members WHERE site_id = ? ORDER BY email").bind(siteId).all())
    .results;
}

/* -------------------------------------------------------------- events */
// points: AI 點數 for AI events (src/site/aiPoints.js); null for everything else.
export async function logEvent(env, siteId, kind, commitId, actor, detail, now, points = null) {
  await env.DB.prepare(
    "INSERT INTO events (site_id, kind, commit_id, actor, detail, created_at, points) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(siteId, kind, commitId || null, actor, detail || null, now ?? Date.now(), points ?? null)
    .run();
}

/* ------------------------------------------------------------ settings */
export async function getSettings(env, keys) {
  const marks = keys.map(() => "?").join(", ");
  const { results } = await env.DB.prepare(`SELECT key, value FROM settings WHERE key IN (${marks})`).bind(...keys).all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}

// value null removes the setting.
export async function setSetting(env, key, value, actor, now) {
  if (value === null || value === undefined) return env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
  return env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
  )
    .bind(key, String(value), now ?? Date.now(), actor || null)
    .run();
}

export const utf8 = (text) => enc.encode(text);
