// LabSite Cloud as a site source. Same interface as the folder and GitHub
// sources, so the editor does not care where files live. Every save is one
// version (commit) on the site's draft; publishing is a separate call.
//
// Each file's content hash is remembered when it is listed or read and sent
// back as the "base" when saving, so the server can refuse a save that would
// overwrite someone else's newer version of the same file.
import { normalizePath, isPagePath } from "./source.js";
import { toBase64 } from "./github.js";
import { readJsonLines } from "./streamJson.js";

export class CloudError extends Error {
  constructor(status, message, data = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function request(fetchImpl, method, url, body) {
  let res;
  try {
    res = await fetchImpl(url, {
      method,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new CloudError(0, "無法連線到 LabSite 雲端，請檢查網路。");
  }
  const isJson = (res.headers.get("Content-Type") || "").includes("json");
  const data = isJson ? await res.json().catch(() => ({})) : {};
  if (!res.ok)
    throw new CloudError(
      res.status,
      data.error || (res.status === 401 ? "登入已過期，請重新整理頁面再登入。" : `雲端回應錯誤（${res.status}）`),
      data,
    );
  return data;
}

// The assistant, answering as it writes: onText gets each new piece of the
// raw answer; resolves with the same result as the plain call.
async function streamAssistant(fetchImpl, url, body, onText) {
  let res;
  try {
    res = await fetchImpl(url + "?stream=1", {
      method: "POST",
      headers: { Accept: "application/x-ndjson", "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new CloudError(0, "無法連線到 LabSite 雲端，請檢查網路。");
  }
  if (!(res.headers.get("Content-Type") || "").includes("ndjson")) {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new CloudError(res.status, data.error || `雲端回應錯誤（${res.status}）`, data);
    return data;
  }
  let result = null;
  let failure = null;
  try {
    await readJsonLines(res, (ev) => {
      if (ev.type === "text") onText(ev.text);
      else if (ev.type === "done") result = ev.result;
      else if (ev.type === "error") failure = new CloudError(ev.status || 500, ev.error || "助手沒有回應，請再試一次。");
    });
  } catch {
    throw new CloudError(0, "連線中斷，助手沒有寫完。請再試一次。");
  }
  if (failure) throw failure;
  if (!result) throw new CloudError(0, "連線中斷，助手沒有寫完。請再試一次。");
  return result;
}

export function cloudApi(fetchImpl = (...a) => fetch(...a)) {
  const call = (method, path, body) => request(fetchImpl, method, "/api" + path, body);
  const site = (id) => "/sites/" + encodeURIComponent(id);
  return {
    me: () => call("GET", "/me"),
    logout: () => call("POST", "/logout", {}),
    createInvite: (email) => call("POST", "/invites", { email }),
    openInvites: () => call("GET", "/admin/invites"),
    operator: () => call("GET", "/admin/operator"),
    saveOperator: (operator) => call("PUT", "/admin/operator", operator),
    recentErrors: () => call("GET", "/admin/errors"),
    clearErrors: () => call("DELETE", "/admin/errors"),
    revokeInvite: (id) => call("DELETE", "/admin/invites/" + id),
    deviceLink: () => call("POST", "/invites/self", {}),
    setPassword: (password, current) => call("POST", "/password", { password, current: current || undefined }),
    passwordLogin: (email, password) => call("POST", "/login/password", { email, password }),
    importSite: (body) => call("POST", "/sites", body),
    wizardPlan: (answers) => call("POST", "/wizard/plan", answers),
    wizardThemes: (description) => call("POST", "/wizard/themes", { description }),
    formInbox: (id) => call("GET", site(id) + "/form"),
    saveForm: (id, body) => call("PUT", site(id) + "/form", body),
    markFormEntry: (id, eid, read) => call("PUT", site(id) + "/form/entries/" + eid, { read }),
    deleteFormEntry: (id, eid) => call("DELETE", site(id) + "/form/entries/" + eid),
    askInfo: (id) => call("GET", site(id) + "/ask"),
    saveAsk: (id, body) => call("PUT", site(id) + "/ask", body),
    // 研究平台同步 (cloud/src/platform.js)
    platform: (id) => call("GET", site(id) + "/platform"),
    platformPreview: (id) => call("POST", site(id) + "/platform/preview", {}),
    platformSync: (id) => call("POST", site(id) + "/platform/sync", {}),
    adminPlatform: () => call("GET", "/admin/platform"),
    setPlatformEmail: (id, email, previous) => call("PUT", "/admin/platform/sites/" + encodeURIComponent(id), { email, previous }),
    testPlatform: (email) => call("POST", "/admin/platform/test", { email }),
    papers: (id) => call("GET", site(id) + "/papers"),
    checkPapers: (id) => call("POST", site(id) + "/papers/check", {}),
    dismissPapers: (id, keys) => call("POST", site(id) + "/papers/dismiss", { keys }),
    socialPost: (id, body) => call("POST", site(id) + "/social-post", body),
    reportSummary: (id, body) => call("POST", site(id) + "/report-summary", body),
    setSitePlan: (id, body) => call("PUT", "/admin/sites/" + encodeURIComponent(id) + "/plan", body),
    createBuildInvite: (email) => call("POST", "/admin/build-invites", { email }),
    buildInvites: () => call("GET", "/admin/build-invites"),
    cancelBuildInvite: (email) => call("DELETE", "/admin/build-invites/" + encodeURIComponent(email)),
    site: (id) => call("GET", site(id)),
    version: (id, ref) => call("GET", site(id) + "/tree?ref=" + encodeURIComponent(ref)),
    history: (id, limit = 50) => call("GET", site(id) + "/history?limit=" + limit),
    pending: (id) => call("GET", site(id) + "/pending"),
    overview: () => call("GET", "/admin/overview"),
    lookupReference: (q) => call("GET", "/lookup/reference?q=" + encodeURIComponent(q)),
    lookupOrcid: (orcid) => call("GET", "/lookup/orcid?id=" + encodeURIComponent(orcid)),
    searchPaper: (title, year) => call("GET", "/lookup/search?title=" + encodeURIComponent(title) + (year ? "&year=" + year : "")),
    getOrcid: (id) => call("GET", site(id) + "/orcid"),
    checkLinks: (id, urls) => call("POST", site(id) + "/check-links", { urls }),
    stats: (id, days = 30) => call("GET", site(id) + "/stats?days=" + days),
    previewLinks: (id) => call("GET", site(id) + "/preview-links"),
    comments: (id) => call("GET", site(id) + "/comments"),
    addComment: (id, body) => call("POST", site(id) + "/comments", body),
    resolveComment: (id, cid, resolved) => call("PUT", site(id) + "/comments/" + cid, { resolved }),
    deleteComment: (id, cid) => call("DELETE", site(id) + "/comments/" + cid),
    makePreviewLink: (id, days, snapshot) => call("POST", site(id) + "/preview-links", { days, snapshot }),
    revokePreviewLink: (id, token) => call("DELETE", site(id) + "/preview-links/" + encodeURIComponent(token)),
    presence: (id, page, leave = false) => call("POST", site(id) + "/presence", leave ? { leave: true } : { page }),
    setOrcid: (id, orcid) => call("PUT", site(id) + "/orcid", { orcid }),
    getLab: (id) => call("GET", site(id) + "/lab"),
    team: (id) => call("GET", site(id) + "/team"),
    addToTeam: (id, email) => call("POST", site(id) + "/team", { email }),
    removeFromTeam: (id, email) => call("DELETE", site(id) + "/team/" + encodeURIComponent(email)),
    teamLink: (id, email) => call("POST", site(id) + "/team/" + encodeURIComponent(email) + "/link", {}),
    setLab: (id, profile) => call("PUT", site(id) + "/lab", { profile }),
    // A file as it is in one version (a commit id, "published" or "draft"); null when absent.
    readAt: async (id, path, ref) => {
      const res = await fetchImpl("/api" + site(id) + "/files/" + path.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(ref), { credentials: "same-origin" });
      if (res.status === 404) return null;
      if (!res.ok) throw new CloudError(res.status, "無法讀取版本中的檔案：" + path);
      return res.text();
    },
    readPublished(id, path) {
      return this.readAt(id, path, "published");
    },
    publish: (id, commit, expected) => call("POST", site(id) + "/publish", { commit, expected }),
    schedulePublish: (id, at, expected) => call("PUT", site(id) + "/schedule", { at, expected }),
    cancelSchedule: (id, schedule) => call("DELETE", site(id) + "/schedule", { schedule }),
    restore: (id, commit, expected) => call("POST", site(id) + "/restore", { commit, expected }),
    addMember: (id, email) => call("POST", site(id) + "/members", { email }),
    removeMember: (id, email) => call("DELETE", site(id) + "/members/" + encodeURIComponent(email)),
    setMemberRole: (id, email, role) => call("PUT", site(id) + "/members/" + encodeURIComponent(email), { role }),
    requestReview: (id, note, expected) => call("POST", site(id) + "/review", { note, expected }),
    returnReview: (id, note, review) => call("POST", site(id) + "/review/return", { note, review }),
    backup: (id) => call("POST", site(id) + "/backup", {}),
    aiTheme: (id, description) => call("POST", site(id) + "/ai-theme", { description }),
    assistant: (id, body, onText) =>
      onText ? streamAssistant(fetchImpl, "/api" + site(id) + "/assistant", body, onText) : call("POST", site(id) + "/assistant", body),
    describePhoto: (id, body) => call("POST", site(id) + "/describe-photo", body),
    quickNews: (id, body) => call("POST", site(id) + "/quick-news", body),
    health: (id, body) => call("POST", site(id) + "/health", body),
    saveHealthReport: (id, report) => call("PUT", site(id) + "/health-report", report),
    importProfile: (id, body) => call("POST", site(id) + "/import-profile", body),
    findTeacher: (id, body) => call("POST", site(id) + "/find-teacher", body),
    aiSettings: () => call("GET", "/admin/ai"),
    saveAiSettings: (patch) => call("PUT", "/admin/ai", patch),
    removeAiKey: () => call("DELETE", "/admin/ai"),
    testAiKey: (key) => call("POST", "/admin/ai/test", key ? { key } : {}),
    saveProviderKey: (provider, key) => call("PUT", "/admin/ai/providers/" + provider, { key }),
    removeProviderKey: (provider) => call("DELETE", "/admin/ai/providers/" + provider),
    providerModels: (provider) => call("GET", "/admin/ai/providers/" + provider + "/models"),
    backupSettings: () => call("GET", "/admin/backup"),
    saveBackupToken: (token) => call("PUT", "/admin/backup", { token }),
    removeBackupToken: () => call("DELETE", "/admin/backup"),
    testBackupToken: (token) => call("POST", "/admin/backup/test", token ? { token } : {}),
    runBackup: () => call("POST", "/admin/backup/run", {}),
    exportUrl: (id, ref = "draft") => "/api" + site(id) + "/export?ref=" + ref,
    fetchImpl,
  };
}

// Opens a one-time invite link (?invite=… in the address bar): trades it for a
// session cookie and removes it from the URL so it is not left in history.
export async function redeemInviteFromUrl(loc = location, hist = history, fetchImpl = (...a) => fetch(...a)) {
  const params = new URLSearchParams(loc.search);
  const invite = params.get("invite");
  if (!invite) return null;
  params.delete("invite");
  const rest = params.toString();
  hist.replaceState(null, "", loc.pathname + (rest ? "?" + rest : "") + (loc.hash || ""));
  try {
    const data = await request(fetchImpl, "POST", "/api/login", { invite });
    return { ok: true, email: data.email };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// 編輯這一頁 on a public site leads here as /?edit=<slug>&page=<path>&sec=<n>.
// → { slug, page, section } or null; take: also removes it from the address bar.
export function editRequest(loc = location, hist = history, take = false) {
  const params = new URLSearchParams(loc.search);
  const slug = params.get("edit");
  if (!slug) return null;
  const page = params.get("page") || "";
  const sec = Number(params.get("sec"));
  if (take) {
    for (const k of ["edit", "page", "sec"]) params.delete(k);
    const rest = params.toString();
    hist.replaceState(null, "", loc.pathname + (rest ? "?" + rest : "") + (loc.hash || ""));
  }
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return null;
  return {
    slug,
    page: /^[A-Za-z0-9_\-./]+\.html$/.test(page) && !page.includes("..") && !page.startsWith("/") ? page : "index.html",
    section: Number.isInteger(sec) && sec >= 0 && sec < 500 ? sec : 0,
  };
}
// The address that shows the public site with its 編輯這一頁 button in this browser.
export const withEditButton = (url) => (url ? url + (url.includes("?") ? "&" : "?") + "ls-edit=on" : url);

// Is this page served by LabSite Cloud, and who is signed in?
// → { status: "ready", me } | { status: "signed-out", error } | { status: "off" }
export async function detectCloud(fetchImpl = (...a) => fetch(...a)) {
  let res;
  try {
    res = await fetchImpl("/api/me", { headers: { Accept: "application/json" }, cache: "no-store", credentials: "same-origin" });
  } catch {
    return { status: "off" };
  }
  if (!(res.headers.get("Content-Type") || "").includes("json")) return { status: "off" };
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) return { status: "signed-out", error: data.error || "請先登入。" };
  if (!res.ok) return { status: "off" };
  return { status: "ready", me: data };
}

// An approval reads an immutable pair of commits, separately from the open editor's working copy.
// Never update its optimistic write hashes while reading history or the approval diff.
export async function releaseSource(siteId, ref, fetchImpl = (...a) => fetch(...a)) {
  const base = "/api/sites/" + encodeURIComponent(siteId);
  const suffix = "?ref=" + encodeURIComponent(ref);
  const data = await request(fetchImpl, "GET", base + "/tree" + suffix);
  if (!ref || data.commit?.id !== ref) throw new CloudError(409, "無法核對版本，請重新整理後再試。");
  const entries = new Map(data.entries.map((f) => [f.path, f]));
  async function raw(path) {
    const entry = entries.get(path);
    if (!entry) throw new CloudError(404, "這個版本沒有此檔案。");
    const url = base + "/files/" + path.split("/").map(encodeURIComponent).join("/") + suffix;
    const res = await fetchImpl(url, { credentials: "same-origin", cache: "no-store" });
    if (!res.ok || res.headers.get("X-Content-Hash") !== entry.hash)
      throw new CloudError(409, "版本不一致，請先重新整理並確認內容。");
    return res;
  }
  return {
    ref,
    listPages: async () => [...entries.keys()].filter(isPagePath),
    listFiles: async () => data.entries,
    readText: async (path) => (await raw(path)).text(),
    readBlob: async (path) => (await raw(path)).blob(),
  };
}

export function cloudSource(site, fetchImpl = (...a) => fetch(...a)) {
  const hashes = new Map();
  const base = "/api/sites/" + encodeURIComponent(site.id);
  const fileUrl = (path) => base + "/files/" + normalizePath(path).split("/").map(encodeURIComponent).join("/");
  async function raw(path) {
    let res;
    try {
      res = await fetchImpl(fileUrl(path), { cache: "no-store", credentials: "same-origin" });
    } catch {
      throw new CloudError(0, "無法連線到 LabSite 雲端。");
    }
    if (!res.ok) throw new CloudError(res.status, "讀取失敗：" + path);
    const h = res.headers.get("X-Content-Hash");
    if (h && !hashes.has(normalizePath(path))) hashes.set(normalizePath(path), h);
    return res;
  }
  const source = {
    kind: "cloud",
    name: site.name,
    writable: true,
    site,
    async listPages() {
      const data = await request(fetchImpl, "GET", base + "/tree");
      // Background lists and reads must not advance the edit base for an already open file.
      for (const e of data.entries) if (!hashes.has(e.path)) hashes.set(e.path, e.hash);
      return data.entries.map((e) => e.path).filter(isPagePath);
    },
    async listFiles(prefix = "") {
      const data = await request(fetchImpl, "GET", base + "/tree");
      for (const e of data.entries) if (!hashes.has(e.path)) hashes.set(e.path, e.hash);
      const p = normalizePath(prefix);
      return data.entries.filter((e) => !p || e.path.startsWith(p + "/")).map((e) => ({ path: e.path, size: e.size }));
    },
    readText: async (path) => (await raw(path)).text(),
    readBlob: async (path) => (await raw(path)).blob(),
    // opts.auto marks an autosave: the server keeps one history entry per sitting.
    async writeFiles(files, message, opts = {}) {
      const baseHashes = {};
      const body = [];
      for (const f of files) {
        const path = normalizePath(f.path);
        baseHashes[path] = hashes.has(path) ? hashes.get(path) : null;
        body.push(
          f.delete
            ? { path, delete: true }
            : f.text !== undefined
              ? { path, text: f.text }
              : { path, base64: toBase64(new Uint8Array(await f.blob.arrayBuffer())) },
        );
      }
      const data = await request(fetchImpl, "POST", base + "/commits", { message, base: baseHashes, files: body, ...(opts.auto ? { auto: true } : {}) });
      for (const [path, hash] of Object.entries(data.hashes || {}))
        if (hash === null) hashes.delete(path);
        else hashes.set(path, hash);
      source.lastSite = data.site;
      return data.commit?.id || null;
    },
    writeText: (path, text) => source.writeFiles([{ path, text }]),
    writeBlob: (path, blob) => source.writeFiles([{ path, blob }]),
  };
  return source;
}

// A schedule approves one exact version (cloud/src/schedule.js). When the draft or the
// public site has moved on since, the job stops at its time: the editor says so at once.
// `site` is an entry of /api/me's sites.
export const scheduleStale = (site) => {
  const s = site?.schedule;
  if (!s || s.error) return false;
  return !s.expected?.draft || s.expected.draft !== site.draft || s.expected.published !== site.published;
};
