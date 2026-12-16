// A backup is a mirror of files owned by LabSite, never of an entire third-party repository.
// Local hashes cover raw bytes (SHA-256), Git hashes cover the Git blob header and content (SHA-1).
import { enc, sha256Hex } from "./bytes.js";
import { getBlob, getSettings, setSetting } from "./repo.js";

export const UNSAFE_DESTINATION = "草稿僅能備份到未啟用 GitHub Pages 的私人儲存庫。請確認儲存庫權限和公開設定。";
export function privateDestination(meta) {
  return meta?.private === true && (!meta.visibility || meta.visibility === "private") &&
    meta.has_pages === false && !meta.archived && !meta.disabled;
}
export function tokenExpiration(response) {
  const raw = response.headers.get("github-authentication-token-expiration");
  if (!raw) return null;
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export async function gitBlobSha(bytes) {
  const header = enc.encode(`blob ${bytes.byteLength}\0`);
  const content = new Uint8Array(header.length + bytes.byteLength);
  content.set(header);
  content.set(bytes,header.length);
  const digest = await crypto.subtle.digest("SHA-1",content);
  return [...new Uint8Array(digest)].map((b)=>b.toString(16).padStart(2,"0")).join("");
}

export function readRemote(listing, prefix) {
  if (listing?.truncated !== false || !Array.isArray(listing.tree))
    throw new Error("GitHub 檔案清單不完整，已停止備份。請改用較小的專用儲存庫。");
  const files = new Map();
  for (const entry of listing.tree) {
    if (entry.type === "tree") continue;
    if (!entry.path?.startsWith(prefix)) continue;
    const path = entry.path.slice(prefix.length);
    if (entry.type !== "blob" || (entry.mode && !["100644","100755"].includes(entry.mode)) ||
        files.has(path) || !/^[a-f0-9]{40}$/.test(entry.sha)) throw new Error("GitHub 檔案格式無法比對，已停止備份。");
    files.set(path,entry.sha);
  }
  return files;
}

export async function checkedContent(env,entry) {
  const bytes = await getBlob(env,entry.hash);
  if (!bytes || bytes.byteLength !== entry.size || await sha256Hex(bytes) !== entry.hash)
    throw new Error("草稿的檔案遺失或內容校驗失敗，請確認雲端版本與已有的備份。");
  return bytes;
}

const drift = () => new Error("GitHub 有其他人修改的檔案，沒有覆寫。請先比對遠端版本和草稿。");
const MAX_NEW_HASHES = 40;
const MAX_READ_BYTES = 32*1024*1024;

/** Bound CPU and R2 reads even on first run. Cache only the conversion of immutable content hashes,
 * never a decision that the remote is still correct. Every attempt compares with a fresh remote list. */
export async function planBackup(env,siteId,local,since,remote,batch,previousBatch=new Map()) {
  const key = "backup-hashes:" + siteId;
  const cached = (await getSettings(env,[key]))[key];
  const hashes = new Map(cached ? JSON.parse(cached) : []);
  let reads=0, volume=0;
  const sha = async (entry) => {
    if (hashes.has(entry.hash)) return hashes.get(entry.hash);
    if (reads >= MAX_NEW_HASHES || (reads && volume + entry.size > MAX_READ_BYTES)) return null;
    const bytes=await checkedContent(env,entry);
    const value=await gitBlobSha(bytes);
    reads++;
    volume+=bytes.length;
    hashes.set(entry.hash,value);
    return value;
  };
  const upload=[], removed=[], expected=new Map();
  let pending=0;
  // Only a file listed in the previous site tree is eligible for deletion.
  // README, workflows, new files on GitHub, other sites and their settings stay untouched.
  for (const [path,entry] of local) {
    const target=await sha(entry);
    if (!target) { pending++; continue }
    expected.set(path,target);
    if (remote.get(path)===target) continue;
    if (/^\.github\//i.test(path)) throw new Error("請在 GitHub 管理 .github 目錄，無法從網站覆寫。");
    if (remote.has(path)) {
      const old=since.get(path);
      if (!old && !previousBatch.has(path)) throw drift();
      const before=previousBatch.get(path) ?? await sha(old);
      if (!before) { pending++; continue }
      if (remote.get(path)!==before) throw drift();
    }
    if (upload.length >= batch) { pending++; continue }
    upload.push({path,entry,sha:target});
  }
  for (const path of new Set([...since.keys(),...previousBatch.keys()])) {
    if (local.has(path) || !remote.has(path) || /^\.github\//i.test(path)) continue;
    const before=previousBatch.get(path) ?? await sha(since.get(path));
    if (!before) { pending++; continue }
    if (remote.get(path) !== before) throw drift();
    removed.push(path);
  }
  if (reads) {
    const keep = new Set([...local.values(),...since.values()].map((entry)=>entry.hash));
    await setSetting(env,key,JSON.stringify([...hashes].filter(([hash])=>keep.has(hash))),"GitHub 備份");
  }
  return {upload, removed:pending ? [] : removed, expected, pending};
}

/** Verify the remote tree *before* the ref moves. Also check unrelated paths from the original tree. */
export function verifyTree(remote,proposed,plan) {
  const next=new Map(remote);
  for (const path of plan.removed) next.delete(path);
  for (const {path,sha} of plan.upload) next.set(path,sha);
  if (next.size !== proposed.size || [...next].some(([path,sha])=>proposed.get(path)!==sha) ||
      (!plan.pending && [...plan.expected].some(([path,sha])=>proposed.get(path)!==sha)))
    throw new Error("GitHub 新版本與預期檔案不符，沒有變更備份分支。");
}
