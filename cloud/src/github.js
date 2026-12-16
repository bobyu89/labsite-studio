// GitHub on the server side, used twice:
//   import  — one tarball download pulls a whole repository into a new site
//   backup  — verify private mirrors after publishing, on changes and at least daily when scheduled
import { reportSiteResult } from "./receipts.js";
import { toBase64 } from "./bytes.js";
import { checkedContent, planBackup, privateDestination, readRemote, tokenExpiration, UNSAFE_DESTINATION, verifyTree } from "./backup-plan.js";
import { parseTar, stripTopDir, gunzip } from "./tar.js";
import { RepoError, loadTree, getCommit, getSite, getSettings, setSetting } from "./repo.js";

/* ------------------------------------------------------- backup token */
// The token that writes backups (and reads private repositories on import):
// the worker's GITHUB_BACKUP_TOKEN secret when set, otherwise the one the
// admin pasted in 平台設定 (stored in D1, never returned by the API).
import { maintenanceKeys, maintenanceView } from "./maintenance.js";

export async function githubToken(env) {
  if (env.GITHUB_BACKUP_TOKEN) return env.GITHUB_BACKUP_TOKEN;
  return (await getSettings(env, ["github_token"])).github_token || "";
}

const cleanToken = (value) => {
  const t = String(value || "").trim();
  if (!/^(github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{20,255})$/.test(t))
    throw new RepoError(400, "這看起來不是 GitHub 的存取權杖。權杖以 github_pat_ 或 ghp_ 開頭，請整串貼上。");
  return t;
};

// Checks a token against each site's backup repository: can it write there?
const NO_WRITE = "權杖沒有寫入權限：到 GitHub 編輯這把權杖，Permissions › Contents 改成 Read and write";

export async function testGithubToken(env, candidate, fetchImpl = fetch) {
  const token = candidate ? cleanToken(candidate) : await githubToken(env);
  if (!token) throw new RepoError(400, "還沒有設定權杖。");
  const { results } = await env.DB.prepare("SELECT slug, github_repo, github_branch FROM sites ORDER BY slug").all();
  const targets = new Set(results.map((s) => repoName(backupTarget(env,s))).filter(Boolean));
  if (env.BACKUP_REPO) targets.add(repoName(parseRepo(env.BACKUP_REPO)));
  if (!targets.size) return { ok:false, error:"尚未設定任何備份儲存庫。", repos:[] };
  let expiresAt = null;
  const repos = [];
  for (const name of targets) {
    const r = { github_repo:name };
    const res = await fetchImpl(`https://api.github.com/repos/${r.github_repo}`, {
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "User-Agent": "LabSite" },
    }).catch(() => null);
    if (res?.status === 401) return { ok: false, error: "權杖無效或已過期，請重新建立一把。", repos: [] };
    if (!res?.ok) {
      repos.push({ repo: r.github_repo, ok: false, error: "權杖看不到這個儲存庫（Repository access 沒有選它）" });
      continue;
    }
    expiresAt = tokenExpiration(res) ?? expiresAt;
    if (!privateDestination(await res.json().catch(()=>null))) {
      repos.push({ repo:r.github_repo, ok:false, error:UNSAFE_DESTINATION });
      continue;
    }
    // The repository's `permissions` field describes the account, not the
    // token: a fine-grained token with Contents "Read-only" still shows
    // push: true. So try what the backup does first — create a blob. The
    // empty blob already exists in nearly every repository, so this leaves
    // nothing behind.
    const probe = await fetchImpl(`https://api.github.com/repos/${r.github_repo}/git/blobs`, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "User-Agent": "LabSite", "Content-Type": "application/json" },
      body: JSON.stringify({ content: "", encoding: "utf-8" }),
    }).catch(() => null);
    const ok = !!probe?.ok;
    repos.push({ repo: r.github_repo, ok, error: ok ? null : NO_WRITE });
  }
  if (!candidate) await saveExpiration(env, token, expiresAt);
  return { ok: repos.every((r) => r.ok), last4: token.slice(-4), expiresAt, repos };
}

const repoName = (t) => t && t.owner + "/" + t.repo;
const saveExpiration = (env,token,expiresAt) => setSetting(env,"github_expiry",
  JSON.stringify({last4:token.slice(-4),expiresAt,checkedAt:Date.now()}),"GitHub 備份");

export async function backupAdminView(env) {
  const values=await getSettings(env, ["github_token","github_expiry",...maintenanceKeys]);
  const stored = values.github_token || "";
  const expiry=JSON.parse(values.github_expiry || "null");
  const token = env.GITHUB_BACKUP_TOKEN || stored;
  const { results } = await env.DB.prepare("SELECT slug, name, github_repo, github_branch, draft_commit, backup_commit, backup_status, backup_error, backup_at, backup_destination, backup_head FROM sites ORDER BY name").all();
  return {
    maintenance: maintenanceView(values),
    configured: !!token,
    source: env.GITHUB_BACKUP_TOKEN ? "env" : stored ? "settings" : null,
    last4: token ? token.slice(-4) : null,
    expiresAt:token && expiry?.last4===token.slice(-4) ? expiry.expiresAt : null,
    sites: results.map((s) => ({ slug: s.slug, name: s.name, repo: repoName(backupTarget(env,s)),
      prefix: backupTarget(env,s)?.prefix, branch: backupTarget(env,s)?.branch,
      head: verifiedAtDestination(env,s) ? s.backup_head : null,
      status: backupState(env,s), error: s.backup_error, at: s.backup_at })),
  };
}

export async function saveGithubToken(env, value, actor) {
  const token = value === null ? null : cleanToken(value);
  await setSetting(env, "github_expiry",null);
  await setSetting(env, "github_token", token, actor);
  if (!token) return;
  // Sites marked "skipped" for want of a token get backed up on the next run.
  await env.DB.prepare("UPDATE sites SET backup_status = NULL WHERE backup_status = 'skipped'").run();
}

const API = "https://api.github.com";
const MAX_IMPORT_FILE = 20 * 1024 * 1024;
// Leave room for the two private-repository checks, tree verification and final ref read.
export const BACKUP_BATCH = 40;

const headers = (token, extra = {}) => ({
  "User-Agent": "labsite-cloud",
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  ...(token ? { Authorization: "Bearer " + token } : {}),
  ...extra,
});

export function parseRepo(text) {
  const m = String(text || "")
    .trim()
    .match(/^(?:https?:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  if (!m) throw new RepoError(400, "GitHub 儲存庫格式應為 owner/name：" + text);
  if ([m[1],m[2]].some((s) => /^\.{1,2}$/.test(s))) throw new RepoError(400, "儲存庫名稱無效。");
  return { owner: m[1], repo: m[2] };
}

// Why GitHub said no, in words a teacher-admin can act on.
async function explain(res, what) {
  let detail = "";
  try {
    detail = (await res.json()).message || "";
  } catch {
    /* not JSON */
  }
  if (res.status === 404) return new RepoError(404, `找不到 GitHub 儲存庫 ${what}，請確認名稱，私人儲存庫需要先設定 GITHUB_BACKUP_TOKEN。`);
  if (res.status === 403 || res.status === 429)
    return new RepoError(503, `GitHub 暫時拒絕下載 ${what}（${res.status}，多半是流量限制），請幾分鐘後再試。${detail ? " " + detail : ""}`);
  return new RepoError(502, `下載 ${what} 失敗（${res.status}）${detail ? " " + detail : ""}`);
}

// The default branch, read the way `git ls-remote` does: one plain HTTP
// request that is not counted against the (tiny, shared-IP) REST API quota.
export async function defaultBranch({ owner, repo, fetchImpl = fetch }) {
  const res = await fetchImpl(`https://github.com/${owner}/${repo}.git/info/refs?service=git-upload-pack`, {
    headers: { "User-Agent": "git/2.45.0 (labsite-cloud)" },
  });
  if (!res.ok) throw await explain(res, `${owner}/${repo}`);
  const m = (await res.text()).match(/symref=HEAD:refs\/heads\/([^\s\0]+)/);
  return m ? m[1] : "main";
}

// Whole repository in one download. Public repos go through codeload (no API
// quota); with a token we use the REST API, which also reaches private repos.
export async function fetchRepoFiles({ owner, repo, branch, token, fetchImpl = fetch }) {
  let ref = branch;
  let res;
  if (token) {
    if (!ref) {
      const meta = await fetchImpl(`${API}/repos/${owner}/${repo}`, { headers: headers(token) });
      if (!meta.ok) throw await explain(meta, `${owner}/${repo}`);
      ref = (await meta.json()).default_branch || "main";
    }
    res = await fetchImpl(`${API}/repos/${owner}/${repo}/tarball/${encodeURIComponent(ref)}`, {
      headers: headers(token),
      redirect: "follow",
    });
  } else {
    if (!ref) ref = await defaultBranch({ owner, repo, fetchImpl });
    const path = ref.split("/").map(encodeURIComponent).join("/");
    res = await fetchImpl(`https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${path}`, {
      headers: { "User-Agent": "labsite-cloud" },
      redirect: "follow",
    });
  }
  if (!res.ok || !res.body) throw await explain(res, `${owner}/${repo}@${ref}`);
  const files = stripTopDir(parseTar(await gunzip(res.body))).filter((f) => {
    if (f.bytes.length > MAX_IMPORT_FILE) return false;
    return !/(^|\/)\.git(\/|$)/.test(f.path);
  });
  if (!files.length) throw new RepoError(400, "這個儲存庫沒有檔案。");
  return { ref, files };
}

/* -------------------------------------------------------------- backup */
async function call(fetchImpl, token, method, url, body) {
  const res = await fetchImpl(url, {
    method,
    redirect:"error",
    headers: headers(token, body ? { "Content-Type": "application/json" } : {}),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    let detail = "";
    try {
      detail = (await res.json()).message || "";
    } catch {
      /* ignore */
    }
    const hint = res.status === 403 && /not accessible/i.test(detail) ? NO_WRITE + "（" : "";
    const why = res.status===401 ? "權杖無效或已過期" : res.status===404 ? "找不到儲存庫或權限不足" : "請檢查權限或稍後再試";
    throw new Error(`${hint}GitHub ${res.status} ${why}` + (hint ? "）" : ""));
  }
  return res.json();
}

async function recordBackup(env, siteId, fields) {
  await env.DB.prepare(
    "UPDATE sites SET backup_status = ?, backup_error = ?, backup_at = ?, backup_commit = COALESCE(?, backup_commit) WHERE id = ?",
  )
    .bind(fields.status, fields.error || null, Date.now(), fields.commit || null, siteId)
    .run();
}

// Mirrors the private draft, including work that has not been published.
// The deployed BACKUP_SHARED_ONLY setting isolates all mirrors from import sources.
// Other installations can still use private, non-Pages source repositories.
export function backupTarget(env, site) {
  if (site.github_repo && env.BACKUP_SHARED_ONLY !== "true") return { ...parseRepo(site.github_repo), branch: site.github_branch || "main", prefix: "" };
  if (env.BACKUP_REPO) return { ...parseRepo(env.BACKUP_REPO), branch: env.BACKUP_BRANCH || "main", prefix: `sites/${site.slug}/` };
  return null;
}

const VALID_FOR = 24 * 60 * 60 * 1000;
function destinationKey(target) {
  return target && JSON.stringify([target.owner, target.repo, target.branch, target.prefix]);
}

// Retain a verification receipt for exactly one draft and one destination. Switching repository,
// branch or directory requires a new comparison, even if the editor has not saved anything since.
function verifiedAtDestination(env, site) {
  return !!site.backup_head && !!site.backup_destination &&
    site.backup_destination === destinationKey(backupTarget(env,site));
}
export function backupState(env, site, now = Date.now()) {
  if (site.backup_status !== "ok") return site.backup_status;
  return site.backup_commit === site.draft_commit && verifiedAtDestination(env,site) &&
    site.backup_at && site.backup_at <= now && now-site.backup_at < VALID_FOR ? "ok" : "pending";
}

// Only an explicitly private, non-Pages repository may receive unpublished content.
// A per-site lease prevents an old job from certifying a newer draft or racing its mirror.
const FIXED_REQUESTS = 10;
const leaseMs = 10 * 60_000;
export async function backupToGitHub(env,siteId,fetchImpl=fetch,options={}) {
  const status=await mirrorDraft(env,siteId,fetchImpl,options);
  const state={error:"failed",partial:"partial",ok:"verified",skipped:"skipped"}[status];
  await reportSiteResult(env,siteId,"backup",state);
  return status;
}
async function mirrorDraft(env, siteId, fetchImpl, {batch=BACKUP_BATCH, verify=false}={}) {
  const site = await getSite(env,siteId);
  const token = await githubToken(env);
  if (!site) return "skipped";
  const target=backupTarget(env,site);
  if (!target || !token || !site.draft_commit) {
    await recordBackup(env,site.id,{status:"skipped"});
    return "skipped";
  }
  if (!verify && backupState(env,site) === "ok") return "ok";
  const key="backup-lock:"+site.id;
  const lease=crypto.randomUUID();
  const start=Date.now();
  const lock=await env.DB.prepare(`INSERT INTO settings(key,value,updated_by,updated_at) VALUES (?,?,'GitHub 備份',?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at WHERE settings.updated_at<?`)
    .bind(key,lease,start,start-leaseMs).run();
  if (!lock.meta.changes) return "partial";
  const current=async()=> (await getSettings(env,[key]))[key]===lease;
  try {
    const {owner,repo,branch,prefix}=target;
    const base=`${API}/repos/${owner}/${repo}`;
    const ref=encodeURIComponent(branch);
    const git=(method,path,body)=>call(fetchImpl,token,method,base+path,body);
    let expiresAt=null;
    const info=await call(async (...args)=>{
      const response=await fetchImpl(...args);
      expiresAt=tokenExpiration(response);
      return response;
    },token,"GET",base);
    await saveExpiration(env,token,expiresAt);
    if(!privateDestination(info)) throw new Error(UNSAFE_DESTINATION);
    const draft=await getCommit(env,site.draft_commit);
    if (!draft || draft.site_id!==site.id) throw new Error("無法確認要備份的版本。");
    const local=await loadTree(env,draft.tree_id);
    const destination=destinationKey(target);
    // A legacy GitHub import is a baseline for the original repository only.
    // A new backup location owns no paths until it verifies a write.
    const sameBase = site.backup_destination ? site.backup_destination === destination : !prefix && !!site.github_repo;
    const previous=sameBase && site.backup_commit && await getCommit(env,site.backup_commit);
    const since=previous && previous.site_id===site.id ? await loadTree(env,previous.tree_id) : new Map();
    const readHead=async()=>(await git("GET",`/git/ref/heads/${ref}`)).object.sha;
    const readFiles=async(tree)=>readRemote(await git("GET",`/git/trees/${tree}?recursive=1`),prefix);
    const head=await readHead();
    const baseTree=(await git("GET",`/git/commits/${head}`)).tree.sha;
    const remote=await readFiles(baseTree);
    // Auto-saves may advance while a batch uploads. Recognise our own verified partial writes next time,
    // without treating a third party's change as one of ours. Never mix targets or branches.
    const progressKey="backup-progress:"+site.id;
    const progress=JSON.parse((await getSettings(env,[progressKey]))[progressKey]||"null");
    const prior=new Map(progress?.destination===destination ? progress.files : []);
    const plan=await planBackup(env,site.id,local,since,remote,Math.min(BACKUP_BATCH,Math.max(1,batch)),prior);
    const entries=plan.removed.map((p)=>({path:prefix+p,mode:"100644",type:"blob",sha:null}));
    for(const {path,entry,sha} of plan.upload) {
      const bytes=await checkedContent(env,entry);
      const blob=await git("POST","/git/blobs",{content:toBase64(bytes),encoding:"base64"});
      if (blob.sha!==sha) throw new Error("GitHub 回傳的檔案校驗值不符，沒有變更備份分支。");
      entries.push({path:prefix+path,mode:"100644",type:"blob",sha});
    }
    let verifiedHead=head;
    if (entries.length) {
      const tree=await git("POST","/git/trees",{base_tree:baseTree,tree:entries});
      verifyTree(remote,await readFiles(tree.sha),plan);
      if (!(await current())) return "partial";
      // Never copy draft titles, notes or the editor's sign-in email into the commit message.
      const commit=await git("POST","/git/commits",{
        message:`LabSite 備份 ${site.draft_commit.slice(0,12)}${plan.pending?"（分批）":""}`,
        tree:tree.sha, parents:[head],
      });
      if (!commit.sha || (commit.tree?.sha && commit.tree.sha!==tree.sha)) throw new Error("GitHub 版本校驗失敗。");
      if (!privateDestination(await git("GET",""))) throw new Error(UNSAFE_DESTINATION);
      await git("PATCH",`/git/refs/heads/${ref}`,{sha:commit.sha,force:false});
      verifiedHead=commit.sha;
    }
    if (await readHead()!==verifiedHead) throw new Error("備份分支已由其他人變更，請重新核對。");
    if (!(await current())) return "partial";
    if (entries.length) {
      for(const item of plan.upload) prior.set(item.path,item.sha);
      for(const path of plan.removed) prior.delete(path);
      await setSetting(env,progressKey,JSON.stringify({destination,files:[...prior]}),"GitHub 備份");
    }
    if (plan.pending) {
      await recordBackup(env,site.id,{status:"partial",error:`尚有 ${plan.pending} 個檔案需要核對或上傳，下次會接續處理。`});
      return "partial";
    }
    const saved = await env.DB.prepare(`UPDATE sites SET backup_status='ok',backup_error=NULL,backup_at=?,backup_commit=?,backup_destination=?,backup_head=?
      WHERE id=? AND draft_commit=? AND EXISTS (SELECT 1 FROM settings WHERE key=? AND value=?)`)
      .bind(Date.now(),site.draft_commit,destination,verifiedHead,site.id,site.draft_commit,key,lease).run();
    if (!saved.meta.changes) {
      await recordBackup(env,site.id,{status:"partial",error:"備份進行中有新的保存，下次將接續核對。"});
      return "partial";
    }
    await setSetting(env,progressKey,null);
    return "ok";
  } catch (e) {
    const known=/^(GitHub |草稿|備份分支|權杖|無法確認|請在 GitHub)/.test(e?.message);
    const error=known && (token.length < 8 || !e.message.includes(token)) ? e.message.slice(0,320) : "備份連線或校驗失敗，請檢查權杖和私人儲存庫。";
    if (await current()) await recordBackup(env,site.id,{status:"error",error});
    return "error";
  } finally {
    await env.DB.prepare("DELETE FROM settings WHERE key=? AND value=?").bind(key,lease).run();
  }
}

// Manual verification also checks unchanged mirrors. The hourly job prioritises pending drafts.
export async function backupAll(env, fetchImpl = fetch, { budget = 45, verify=false } = {}) {
  if (!(await githubToken(env))) return [];
  const {results}=await env.DB.prepare(
    `SELECT id,slug,github_repo,github_branch,draft_commit,backup_commit,backup_status,backup_at,backup_destination,backup_head
      FROM sites WHERE draft_commit IS NOT NULL
      ORDER BY CASE WHEN backup_commit IS draft_commit AND backup_status='ok' THEN 1 ELSE 0 END, COALESCE(backup_at,0)`,
  ).all();
  const done=[];
  let calls=0;
  const counted=(...args)=>{
    if (++calls>budget) throw new Error("GitHub 請求額度不足，下次繼續核對。");
    return fetchImpl(...args);
  };
  for (const site of results) {
    if (!verify && backupState(env,site) === "ok") continue;
    const left=budget-calls;
    if (left<=FIXED_REQUESTS) break;
    done.push([site.slug,await backupToGitHub(env,site.id,counted,{batch:left-FIXED_REQUESTS,verify})]);
  }
  return done;
}
