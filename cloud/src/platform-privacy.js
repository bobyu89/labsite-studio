// Only records the website itself added can be automatically withdrawn. This module
// runs both before publishing and when the public Worker serves a protected tree.
import { RepoError, getSite, resolveRef, blobStream, sideCommit, getSettings, utf8, checkContents } from "./repo.js";
import { planSync, SYNC_ACTOR, PUBLICATION_PAGE, MEMBERS_PAGE, PUB_DATA_FILE } from "../../src/site/platformSync.js";
import { isPagePath } from "../../src/site/source.js";

const MAX_FILE_BYTES = 600_000;
// The pages sync reads: publications, members, and where a teacher's profile usually is.
const PROFILE_PAGE = /(^|\/)(index|pi|about|profile|professor|teacher|advisor|bio|contact)\.html?$/i;
const wanted = (p) => (isPagePath(p) && (PUBLICATION_PAGE.test(p) || MEMBERS_PAGE.test(p) || PROFILE_PAGE.test(p))) || PUB_DATA_FILE.test(p) || p === "js/enrich.js";

async function readMap(env,id) {
  const key = "platform-map:" + id;
  const raw = (await getSettings(env, [key]))[key];
  if (raw == null) return {};
  try {
    const map = JSON.parse(raw);
    if (map && typeof map === "object" && !Array.isArray(map)) return map;
  } catch { /* an unreadable index must not be silently replaced with an empty one */ }
  throw new RepoError(409, "無法核對網站的同步紀錄，請先檢查備份。");
}

export async function readTexts(env, tree) {
  const texts = {};
  for (const [path, entry] of tree) {
    if (!wanted(path)) continue;
    if (entry.size>MAX_FILE_BYTES) {
      if (PUBLICATION_PAGE.test(path)||MEMBERS_PAGE.test(path)||PUB_DATA_FILE.test(path))
        throw new RepoError(409,"成員或成果頁面太大，無法完整核對，請在編輯器確認。");
      continue;
    }
    const stream = await blobStream(env, entry.hash);
    if (!stream) throw new RepoError(409,"缺少網站檔案，無法完整核對，請先檢查版本。");
    texts[path] = await new Response(stream).text();
  }
  return texts;
}

// Retain only private matching records for previously synchronised entries. A restored version or
// a direct rollback must not bring back a withdrawn student or a hidden paper. Never infer ownership
// of existing handwritten entries. A new opt-in by that same member releases their old restriction.
const privacyKey = (id) => "platform-withdrawn:"+id;
export async function reconciliation(env,siteId,data,persist,now) {
  const prior=await readMap(env,siteId);
  const key=privacyKey(siteId);
  const value=(await getSettings(env,[key]))[key];
  const retired=value ? JSON.parse(value) : {members:{},pubs:{}};
  const map={...prior,members:{...prior.members},pubs:{...prior.pubs}};
  const known = {members:new Set(data.members.map(m=>m.id)),pubs:new Set(data.publications.map(p=>p.id))};
  for(const kind of ["members","pubs"]) {
    for(const id of Object.keys(retired[kind])) if (known[kind].has(id)) delete retired[kind][id];
    for(const [id,r] of Object.entries(map[kind])) {
      if (known[kind].has(id)) continue;
      if (kind==="members" ? r.owned : data.complete && r.places?.length) retired[kind][id]=r;
    }
    Object.assign(map[kind],retired[kind]);
  }
  const next=Object.keys(retired.members).length || Object.keys(retired.pubs).length ? JSON.stringify(retired) : null;
  if (persist && next!==(value??null)) {
    // Do not allow an old run to remove a newer restriction. Invalidate bearer links in the same
    // write as a withdrawal (even if a later rendering or publication step fails).
    const write = next
      ? env.DB.prepare(`INSERT INTO settings (key,value,updated_at,updated_by)
          SELECT ?1,?2,?3,?4 WHERE (SELECT value FROM settings WHERE key=?1) IS ?5
          ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
        .bind(key,next,now,SYNC_ACTOR,value??null)
      : env.DB.prepare("DELETE FROM settings WHERE key=? AND value=?").bind(key,value);
    const batch = [write];
    if (next) batch.push(env.DB.prepare("UPDATE preview_links SET revoked_at=? WHERE site_id=? AND revoked_at IS NULL AND changes()=1")
      .bind(now,siteId));
    const [written] = await env.DB.batch(batch);
    if (!written.meta.changes) throw new RepoError(409,"公開名單已更新，請重新同步。");
  }
  return {map,protectedRecords:!!next,rules:next};
}

export async function assertPublishable(env,tree,withdrawn) {
  if (!withdrawn) return;
  await import("./dom.js");
  const data={teacher:{},members:[],publications:[],complete:true};
  const check=planSync({texts:await readTexts(env,tree),data,map:JSON.parse(withdrawn),mode:"removals"});
  if(check.changes.length || check.suggestions.length)
    throw new RepoError(409,"這個版本包含已停止公開的成員或成果，請先從研究平台同步，核對後再發布。");
}

// A manual sync, an hourly sync and a reassignment share one short-lived site lock.
// Ordinary edits remain available. The pointer checks below protect them at the write.
const lockLost = () => new RepoError(409, "網站正在同步或更新對應，請稍後重新整理再試。");
export async function withSyncLock(env, siteId, work) {
  const key = "platform-lock:" + siteId;
  const token = crypto.randomUUID();
  const now = Date.now();
  const acquired = await env.DB.prepare(`INSERT INTO settings(key,value,updated_at,updated_by) VALUES(?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by
      WHERE settings.updated_at < ?`)
    .bind(key,token,now,SYNC_ACTOR,now - 20*60_000).run();
  if (!acquired.meta.changes) throw lockLost();
  try {
    return await work({
      key, token,
      async check() {
        if ((await getSettings(env,[key]))[key] !== token) throw lockLost();
      },
      async set(name, value, at) {
        const result = await env.DB.prepare(`INSERT INTO settings(key,value,updated_at,updated_by)
          SELECT ?,?,?,? WHERE (SELECT value FROM settings WHERE key=?)=?
          ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
          .bind(name,value,at,SYNC_ACTOR,key,token).run();
        if (!result.meta.changes) throw lockLost();
      },
    });
  } finally {
    await env.DB.prepare("DELETE FROM settings WHERE key=? AND value IN (?,?)").bind(key,token,token+":done").run();
  }
}

const noRecords = { teacher:{}, members:[], publications:[], complete:true };

// Build over the actual public tree independently of the private draft. These
// immutable side versions change no pointers until both have been checked.
async function prepareRemoval(env, site, id, rules, now) {
  if (!id || !rules) return id;
  await import("./dom.js");
  const { tree } = await resolveRef(env, site, id);
  const texts = await readTexts(env, tree);
  const out = planSync({ texts, data:noRecords, map:JSON.parse(rules), mode:"removals" });
  if (out.suggestions.length)
    throw new RepoError(409, "部分自動加入的成員或成果無法辨認。請先核對中英文頁面並移除重複或改寫的項目，再調整對應。這次保留原有連線。");
  const files = Object.entries(out.texts).map(([path,text]) => ({ path,bytes:utf8(text) }));
  if (!files.length) return id;
  const side = await sideCommit(env,site.id,id,{
    files, author:SYNC_ACTOR, message:"變更老師對應前移除自動加入的成員與成果", now,
  });
  if (!side) throw lockLost();
  const next = await resolveRef(env,site,side.id);
  await checkContents(env,next.tree);
  await assertPublishable(env,next.tree,rules);
  return side.id;
}

export async function changeLink(env, id, old, nextEmail, actor, now, lease) {
  const site = await getSite(env,id);
  if (!site) throw new RepoError(404, "找不到這個網站。");
  const {rules} = old ? await reconciliation(env,id,noRecords,false) : {};
  const draft = await prepareRemoval(env,site,site.draft_commit,rules,now);
  const live = site.draft_commit === site.published_commit ? draft :
    await prepareRemoval(env,site,site.published_commit,rules,now);
  // Turn this lease into a commit marker only if the expected teacher and both
  // versions still match. All following statements are conditional on that marker.
  const marker = lease.token + ":done";
  const match = "(SELECT value FROM settings WHERE key=?)=?";
  const guarded = (sql,...args) => env.DB.prepare(sql + " AND " + match).bind(...args,lease.key,marker);
  const write = (name,value) => env.DB.prepare(`INSERT INTO settings(key,value,updated_at,updated_by)
    SELECT ?,?,?,? WHERE ${match}
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by`)
    .bind(name,value,now,actor,lease.key,marker);
  const batch = [
    env.DB.prepare(`UPDATE sites SET draft_commit=?,published_commit=? WHERE id=? AND
      draft_commit IS ? AND published_commit IS ? AND (SELECT value FROM settings WHERE key=?) IS ? AND ${match}`)
      .bind(draft,live,id,site.draft_commit,site.published_commit,"platform:"+id,old,lease.key,lease.token),
    env.DB.prepare("UPDATE settings SET value=? WHERE key=? AND value=? AND changes()=1")
      .bind(marker,lease.key,lease.token),
    guarded("DELETE FROM settings WHERE key IN (?,?,?)","platform:"+id,"platform-map:"+id,"platform-state:"+id),
  ];
  if (nextEmail) batch.push(write("platform:"+id,nextEmail));
  if (rules) batch.push(write(privacyKey(id),rules));
  if (old) {
    batch.push(guarded("UPDATE preview_links SET revoked_at=? WHERE site_id=? AND revoked_at IS NULL",now,id));
    // A pending count from the previous teacher does not belong to the new connection.
    batch.push(guarded("UPDATE platform_syncs SET pending=0 WHERE site_id=? AND pending<>0",id));
  }
  batch.push(env.DB.prepare(`INSERT INTO events(site_id,kind,commit_id,actor,detail,created_at)
    SELECT ?,'platform_link',?,?,?,? WHERE ${match}`)
    .bind(id,live,actor,nextEmail || "（取消對應）",now,lease.key,marker));
  const [moved] = await env.DB.batch(batch);
  if (!moved.meta.changes) throw new RepoError(409,"連線或網站內容剛改變，請重新整理後再確認。這次未調整對應。");
}
