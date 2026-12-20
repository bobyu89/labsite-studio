import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { createHistory, historyReducer } from "../domain/history.js";
import { dbGet, dbPut, dbDelete, STORES } from "../domain/db.js";
import {
  editHtml,
  parsePage,
  sectionElements,
  moveSection,
  removeSection,
  duplicateSection,
  setText,
  setAttribute,
  setButtonFx,
  writeHead,
  addItem,
  removeItem,
  moveItem,
  pairOf,
  structureSignature,
  insertSection,
  sectionSnippet,
  setSectionMotion,
  applyInlineText,
} from "../site/page.js";
import { loadLibrary, snippetPath, LIBRARY_PATH } from "../site/library.js";
import { THEME_PATH, readTheme, patchTheme } from "../site/themes.js";
import { SKINS_PATH, SITE_CSS, loadSkins, readSkin, themeForSkin, withCurrent } from "../site/skins.js";
import { prepareImage, formatBytes, isImagePath, referencedImages, toAiImage } from "../site/images.js";
import { readSiteFields, patchSiteField } from "../site/siteData.js";
import { readAlbum, writeAlbum, defaultCaption, albumPath } from "../site/album.js";
import { readNews, writeNews, detachSheet } from "../site/news.js";
import { moveOffSheets } from "../site/sheets.js";
import { checkSite, externalLinks, resolveLink } from "../site/publishCheck.js";
import { academicRelease } from "../site/academicRelease.js";
import { imageSize } from "../site/designCheck.js";
import { typesetChanges, applyTypeset, pdfLinks, applyPdfLabels, targetShape, offShape, cropBox, replaceImageSrc, setMissingAlt } from "../site/autofix.js";
import { memberLists } from "../site/semester.js";
import { outOfSync } from "../site/pairSync.js";
import { TEXT_FILE, planRelocation } from "../site/relocate.js";
import { TEXT_SIZE_FILES, readTextSize, writeTextSize, carryTextSize } from "../site/textSize.js";
import {
  ALBUMS_PATH,
  RUNTIME_FILES,
  emptyAlbums,
  parseAlbums,
  serializeAlbums,
  albumAssetPath,
  photoBlock,
  albumBlock,
  textBlock,
  ensureBlockAssets,
  adoptHeading,
} from "../site/albums.js";
import { blockById } from "../site/blockCatalog.js";
import { embedBlock } from "../site/embeds.js";
import { COLORS_FILE, readPalette, recolorMap, applyColorMap, writePreview, stripPreview, hasPreview, colorsRecord, restoreMap } from "../site/palette.js";
import { directorySource, detectDevSource, urlSource, normalizePath, stagedSource, resolveFrom, isPagePath } from "../site/source.js";
import { createPreviewCache, invalidatePreviewCache } from "../site/preview.js";
import { detectCloud, cloudApi, cloudSource, releaseSource, redeemInviteFromUrl } from "../site/cloud.js";
import { pageLabel, saveMessage } from "../site/labels.js";
export { pageLabel, saveMessage };
// How long after the last change a cloud site's edits are saved as a draft.
export const AUTOSAVE_DELAY = 20_000;
import {
  NAV_FILES,
  readNav,
  writeNav,
  navItems,
  navPages,
  supportsGroups,
  navRename as navRenameRaw,
  navRemove as navRemoveRaw,
  navMove as navMoveRaw,
  navAddPage,
  navAddGroup as navAddGroupRaw,
  navDropPage,
  slugFor,
  makePage,
  renamePage,
  sitemapAdd,
  sitemapRemove,
  linksTo,
} from "../site/nav.js";
import {
  githubSource,
  githubUser,
  defaultBranch,
  parseRepo,
  loadConfig,
  loginAvailable,
  startLogin,
  finishLogin,
  TOKEN_KEY,
  REPO_KEY,
} from "../site/github.js";

const SITE_DATA = "js/data.js";
const LAST = "last-project";
const local = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};

function sortPages(pages) {
  const rank = (p) => (p.startsWith("en/") ? 1 : 0);
  const order = ["index", "pi", "research", "projects", "publications", "conferences", "awards", "patents", "members", "education", "collaboration", "resources", "gallery"];
  const key = (p) => {
    const i = order.indexOf(p.split("/").pop().replace(/\.html$/, ""));
    return i < 0 ? 99 : i;
  };
  return pages
    .filter((p) => !/^google[0-9a-f]+\.html$/.test(p))
    .sort((a, b) => rank(a) - rank(b) || key(a) - key(b) || a.localeCompare(b));
}

// A bundled example can supply a source on mount. It never needs to
// discover a server, inspect saved repositories, or finish an OAuth flow.
export function useProject(notify, initialSource = null) {
  const [project, setProject] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [originals, setOriginals] = useState({});
  const [current, setCurrent] = useState(null);
  const [selected, setSelected] = useState(0);
  const [focus, setFocus] = useState(null);
  const [siteData, setSiteData] = useState(null);
  // The menu: { spec, text, original }. When the menu lives in js/data.js
  // (templates) its text is siteData.text and only `spec` is used here.
  const [navFile, setNavFile] = useState(null);
  // The site's section library (labsite/library.json), or null if it has none.
  const [library, setLibrary] = useState(null);
  // css/theme.css of template-based sites: { text, original }, or null.
  const [theme, setThemeState] = useState(null);
  // Sites without css/theme.css keep their text size in the main stylesheet.
  const [textCss, setTextCss] = useState(null);
  // 配色: the main colour being previewed, and the remembered original palette.
  const [colorSeed, setColorSeed] = useState(null);
  const [colorRecord, setColorRecord] = useState(null);
  // The cloud album (data/albums.json); original is null while the site has none.
  const [albumsFile, setAlbumsFile] = useState(null);
  // Skins the site can switch to, and the css/site.css being previewed:
  // { list, current, text, original, pending } or null.
  const [skin, setSkin] = useState(null);
  // Images picked but not yet saved: site path → { file, page }. They are
  // written in the same commit as the page that references them.
  const [staged, setStaged] = useState({});
  const [working, setBusy] = useState(false);
  const [loadingPage, setLoadingPage] = useState(null);
  const busy = working || !!loadingPage;
  const navigation = useRef(0);
  const saveQueue = useRef(Promise.resolve());
  // { status: "idle" | "saving" | "saved" | "error", at, error }
  const [autosave, setAutosave] = useState({ status: "idle", at: null, error: null });
  const [error, setError] = useState(null);
  const [remembered, setRemembered] = useState(null);
  const [devInfo, setDevInfo] = useState(null);
  // LabSite Cloud: "checking" until /api/me answers; "ready" when this page is
  // served by the cloud editor and someone is signed in; "off" elsewhere.
  const [cloud, setCloud] = useState({ status: initialSource ? "off" : "checking", me: null, error: null });
  const cloudCalls = useMemo(() => cloudApi(), []);
  const cache = useRef(createPreviewCache());
  const scrolls = useRef({});
  const [gh, setGh] = useState({
    token: initialSource ? "" : local.get(TOKEN_KEY) || "",
    user: null,
    config: null,
    busy: !initialSource,
    error: null,
    lastRepo: initialSource ? "" : local.get(REPO_KEY) || "",
  });
  const openGithubRef = useRef(null);

  useEffect(() => {
    if (initialSource) {
      openSource(initialSource);
      return;
    }
    (async () => {
      const invite = await redeemInviteFromUrl();
      const c = await detectCloud();
      setCloud({ me: null, ...c, error: invite && !invite.ok ? invite.error : c.error || null });
    })();
    detectDevSource().then((s) => s && setDevInfo(s));
    if (typeof indexedDB !== "undefined")
      dbGet(STORES.projects, LAST)
        .then((r) => r && r.handle && setRemembered(r))
        .catch(() => {});
    // GitHub: load runtime config, finish a pending OAuth redirect, validate a stored token.
    (async () => {
      const config = await loadConfig();
      let token = local.get(TOKEN_KEY) || "";
      let error = null;
      let fresh = false;
      try {
        const t = await finishLogin(config);
        if (t) {
          token = t;
          fresh = true;
          local.set(TOKEN_KEY, t);
        }
      } catch (e) {
        error = e.message;
      }
      let user = null;
      if (token) {
        try {
          user = await githubUser(token);
        } catch (e) {
          error = e.message;
          token = "";
          local.set(TOKEN_KEY, null);
        }
      }
      setGh((g) => ({ ...g, token, user, config, busy: false, error }));
      const last = local.get(REPO_KEY);
      if (fresh && user && last && openGithubRef.current) openGithubRef.current(last);
    })();
  }, []);

  const dirtyPages = Object.keys(drafts).filter(
    (p) => drafts[p].present !== originals[p],
  );
  const siteDirty = !!siteData && siteData.text !== siteData.original;
  const themeDirty =
    (!!theme && theme.text !== theme.original) || (!!skin && skin.text !== skin.original) || (!!textCss && stripPreview(textCss.text) !== textCss.original);
  const albumsDirty = !!albumsFile && albumsFile.text !== (albumsFile.original ?? serializeAlbums(emptyAlbums()));
  const navInData = navFile?.spec.path === SITE_DATA;
  const navText = navFile ? (navInData ? siteData?.text ?? null : navFile.text) : null;
  const navOriginal = navFile ? (navInData ? siteData?.original ?? null : navFile.original) : null;
  const nav = useMemo(() => (navText !== null && navFile ? readNav(navText, navFile.spec) : null), [navText, navFile?.spec]);
  // Menu edits in their own file (js/components.js); in js/data.js they count as siteDirty.
  const navFileDirty = !!navFile && !navInData && navFile.text !== navFile.original;
  const navDirty = navText !== null && navText !== navOriginal;
  const anyDirty = dirtyPages.length > 0 || siteDirty || themeDirty || albumsDirty || navFileDirty;
  useEffect(() => {
    const onLeave = (e) => {
      if (anyDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [anyDirty]);

  // A late read must not replace a newer selection, including a return to
  // a cached page. Keep the old page and selection together until success.
  const openPage = useCallback(
    async (path, { source, section = 0 } = {}) => {
      const from = source || project?.source;
      if (!from) return false;
      const request = ++navigation.current;
      try {
        // An explicit source is a new project or a fresh read after restore.
        if (source || !drafts[path]) {
          setLoadingPage(path);
          const html = await from.readText(path);
          if (request !== navigation.current) return false;
          parsePage(html);
          // Another editor operation can have loaded and edited this page
          // while the request was pending. Keep that draft and its baseline.
          setOriginals((o) => o[path] !== undefined ? o : { ...o, [path]: html });
          setDrafts((d) => d[path] ? d : { ...d, [path]: createHistory(html) });
        }
        setCurrent(path);
        setSelected(section ?? 0);
        setFocus(null);
        setError(null);
        return true;
      } catch (e) {
        if (request === navigation.current) setError("無法讀取頁面 " + path + "：" + e.message);
        return false;
      } finally {
        if (request === navigation.current) setLoadingPage(null);
      }
    },
    [project, drafts],
  );

  async function openSource(source, startPage, startSection = 0, reviewIntake = false) {
    navigation.current++;
    setLoadingPage(null);
    setBusy(true);
    setError(null);
    try {
      const pages = sortPages(await source.listPages());
      if (!pages.length) throw new Error("這個位置沒有任何 .html 頁面。");
      let data = null;
      try {
        const text = await source.readText(SITE_DATA);
        const parsed = readSiteFields(text);
        if (parsed.ok) data = { text, original: text, fields: parsed.fields };
      } catch {
        data = null;
      }
      let navState = null;
      for (const spec of NAV_FILES) {
        const text = spec.path === SITE_DATA ? (data ? data.text : null) : await source.readText(spec.path).catch(() => null);
        if (text !== null && readNav(text, spec)) {
          navState = { spec, text, original: text };
          break;
        }
      }
      const lib = await loadLibrary(source);
      let themeFile = null;
      try {
        const text = await source.readText(THEME_PATH);
        if (readTheme(text)) themeFile = { text, original: text };
      } catch {
        themeFile = null;
      }
      cache.current = createPreviewCache();
      scrolls.current = {};
      let skinState = null;
      const skins = themeFile ? await loadSkins(source) : null;
      if (skins) {
        try {
          const css = await source.readText(SITE_CSS);
          skinState = { list: skins.skins, current: skins.current, text: css, original: css, pending: null };
        } catch {
          skinState = null;
        }
      }
      setLibrary(lib);
      let textFile = null;
      if (!themeFile)
        for (const path of TEXT_SIZE_FILES) {
          const text = await source.readText(path).catch(() => null);
          if (text !== null) {
            textFile = { path, text, original: text };
            break;
          }
        }
      setTextCss(textFile);
      setColorSeed(null);
      try {
        setColorRecord(JSON.parse(await source.readText(COLORS_FILE)));
      } catch {
        setColorRecord(null);
      }
      const albumsText = await source.readText(ALBUMS_PATH).catch(() => null);
      setAlbumsFile({ text: albumsText ?? serializeAlbums(emptyAlbums()), original: albumsText });
      setThemeState(themeFile);
      setSkin(skinState);
      setCurrent(null);
      setDrafts({});
      setOriginals({});
      setStaged({});
      setSiteData(data);
      setNavFile(navState);
      setProject({ source, pages, reviewIntake });
      setAutosave({ status: "idle", at: null, error: null });
      if (source.kind === "directory")
        dbPut(STORES.projects, LAST, { handle: source.handle, name: source.name, at: Date.now() }).catch(() => {});
      const first = pages.includes(startPage) ? startPage : pages.includes("index.html") ? "index.html" : pages[0];
      // 編輯這一頁 (from the public site) arrives with the block that was on screen.
      if (!(await openPage(first, { source, section: first === startPage ? startSection : 0 }))) return;
      if (!source.offline) notify("已開啟「" + source.name + "」，共 " + pages.length + " 個頁面。");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function openDirectory() {
    if (!window.showDirectoryPicker) {
      setError("此瀏覽器不支援選擇資料夾，請改用 Chrome 或 Edge，或使用開發伺服器模式。");
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite", id: "labsite" });
      await openSource(directorySource(handle));
    } catch (e) {
      if (e.name !== "AbortError") setError("無法開啟資料夾：" + e.message);
    }
  }
  async function reopenRemembered() {
    if (!remembered?.handle) return;
    try {
      const perm = await remembered.handle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") throw new Error("未取得資料夾寫入權限。");
      await openSource(directorySource(remembered.handle));
    } catch (e) {
      setError(e.message);
    }
  }
  function forgetRemembered() {
    dbDelete(STORES.projects, LAST).catch(() => {});
    setRemembered(null);
  }
  const openDev = () => devInfo && openSource(devInfo);
  const openUrl = (base) => openSource(urlSource(base));

  /* ------------------------------------------------------------- cloud */
  async function refreshCloud() {
    try {
      const me = await cloudCalls.me();
      setCloud({ status: "ready", me, error: null });
      return me;
    } catch (e) {
      setCloud((c) => ({ ...c, error: e.message }));
      return null;
    }
  }
  const openCloud = (site, startPage, startSection, options) => openSource(cloudSource(site), startPage, startSection, options?.reviewIntake);
  const cloudSiteId = project?.source.kind === "cloud" ? project.source.site.id : null;
  const cloudSite = cloudSiteId ? cloud.me?.sites.find((x) => x.id === cloudSiteId) || project.source.site : null;
  // opts.message replaces the usual "已發布" notice (false: say nothing, the caller shows its own).
  async function publishCloud(commitId, opts = {}) {
    if (!cloudSiteId || (!commitId && !opts.undoId)) return false;
    setBusy(true);
    try {
      // An autosave still on its way must land first, or the version before it would go live.
      await saveQueue.current;
      const expected = opts.expected || { draft:cloudSite.draft, published:cloudSite.published };
      const result = opts.undoId
        ? await cloudCalls.undoPublication(cloudSiteId, opts.undoId, expected)
        : await cloudCalls.publish(cloudSiteId, commitId, expected);
      const { site } = result;
      publishedCache.current = {};
      setSyncTick((n) => n + 1);
      await refreshCloud();
      const backup = site.backup?.status === "error" ? "GitHub 備份失敗：" + site.backup.error : "";
      if (opts.message !== false) notify((opts.message || "已發布，網站幾秒內就會更新。") + backup);
      else if (backup) notify(backup);
      return result;
    } catch (e) {
      setError((opts.undoId ? "撤回發布失敗：" : "發布失敗：") + e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function restoreCloud(commitId) {
    if (!cloudSiteId) return false;
    setBusy(true);
    try {
      await saveQueue.current;
      const expected = { draft:cloudSite.draft, published:cloudSite.published };
      const r = await cloudCalls.restore(cloudSiteId, commitId, expected);
      await refreshCloud();
      await openSource(cloudSource(r.site), current);
      notify(r.noop ? "目前內容已經和這一版相同。" : "已還原成這一版（另存為新版本），按「發布」後網站才會更新。");
      return true;
    } catch (e) {
      setError("還原失敗：" + e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // 從研究平台同步: what was typed is saved first, then the server saves the
  // platform's changes as one version and the editor reopens on it.
  async function syncPlatformCloud() {
    if (!cloudSiteId) return null;
    setBusy(true);
    try {
      if (!(await flushRef.current())) return null;
      await saveQueue.current;
      const r = await cloudCalls.platformSync(cloudSiteId);
      await refreshCloud();
      if (r.commit) await openSource(cloudSource(r.site), current);
      return r;
    } catch (e) {
      setError("從研究平台同步失敗：" + e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------------ GitHub */
  const loginGithub = async () => {
    if (!loginAvailable(gh.config)) {
      setGh((g) => ({ ...g, error: "尚未設定 GitHub 登入服務，請先完成 worker 與 labsite.config.json。" }));
      return;
    }
    setGh((g) => ({ ...g, error: null }));
    try {
      await startLogin(gh.config);
    } catch (e) {
      setGh((g) => ({ ...g, error: e.message }));
    }
  };
  async function setGithubToken(token) {
    const t = String(token || "").trim();
    if (!t) return;
    setGh((g) => ({ ...g, busy: true, error: null }));
    try {
      const user = await githubUser(t);
      local.set(TOKEN_KEY, t);
      setGh((g) => ({ ...g, token: t, user, busy: false }));
    } catch (e) {
      setGh((g) => ({ ...g, busy: false, error: e.message }));
    }
  }
  function logoutGithub() {
    local.set(TOKEN_KEY, null);
    setGh((g) => ({ ...g, token: "", user: null, error: null }));
    if (project?.source.kind === "github") closeProject();
  }
  async function openGithub(repoText, branch, { readOnly = false } = {}) {
    const parsed = parseRepo(repoText);
    if (!parsed) {
      setError("請輸入 owner/repo 或 GitHub 網址。");
      return;
    }
    const token = readOnly ? "" : gh.token;
    setBusy(true);
    try {
      const b = branch?.trim() || (await defaultBranch(parsed.owner, parsed.repo, token));
      const full = parsed.owner + "/" + parsed.repo;
      local.set(REPO_KEY, full);
      setGh((g) => ({ ...g, lastRepo: full }));
      await openSource(githubSource({ ...parsed, branch: b, token }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  openGithubRef.current = (full) => openGithub(full);
  function closeProject() {
    navigation.current++;
    setLoadingPage(null);
    for (const p of cache.current.urls.keys()) invalidatePreviewCache(cache.current, p);
    setProject(null);
    setDrafts({});
    setOriginals({});
    setStaged({});
    setCurrent(null);
    setSiteData(null);
    setNavFile(null);
    setLibrary(null);
    setThemeState(null);
    setTextCss(null);
    setAlbumsFile(null);
    setSkin(null);
    setError(null);
  }

  /* ----------------------------------------------------------- editing */
  const state = current ? drafts[current] : null;
  function dispatch(action, path = current) {
    if (!path) return;
    setDrafts((d) => (d[path] ? { ...d, [path]: historyReducer(d[path], action) } : d));
  }
  function edit(mutate, group, path = current) {
    dispatch(
      {
        type: "change",
        update: (html) => editHtml(html, mutate),
        group,
        at: Date.now(),
      },
      path,
    );
  }
  const section = (doc, i) => sectionElements(doc)[i];

  /* ---------------------------------------------------- language pairs */
  // zh ↔ en/ pages are hand-written copies. Structural edits (sections and
  // items) are mirrored to the paired page while both still share the same
  // structure; text is translated in the 對照 panel.
  const [mirror, setMirror] = useState(true);
  const pair = project && current ? pairOf(current, project.pages) : null;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  // The teacher reviewed these exact pages. If an edit has overtaken the
  // preview, don't apply a partial batch or throw away the newer content.
  function applyAcademicUpdates(updates) {
    const stale = (loaded) => updates.some(({ path, before }) => loaded[path] && loaded[path].present !== before);
    if (!project?.source.writable || !updates.length || stale(draftsRef.current) ||
        updates.some(({ path }) => !project.pages.includes(path))) return false;
    const at = Date.now();
    const unloaded = updates.filter(({ path }) => !draftsRef.current[path]);
    if (unloaded.length) setOriginals((previous) => {
      const next = { ...previous };
      for (const { path, before } of unloaded) next[path] ??= before;
      return next;
    });
    setDrafts((previous) => {
      if (stale(previous)) return previous;
      const next = { ...previous };
      for (const { path, before, after } of updates) {
        next[path] = historyReducer(previous[path] ?? createHistory(before), { type: "change", update: () => after, at });
      }
      return next;
    });
    return true;
  }
  // Loads a page into drafts without switching to it. Resolves to its HTML.
  async function ensureLoaded(path) {
    const known = draftsRef.current[path];
    if (known) return known.present;
    try {
      const html = await project.source.readText(path);
      const loaded = draftsRef.current[path];
      if (loaded) return loaded.present;
      parsePage(html);
      setOriginals((o) => o[path] !== undefined ? o : { ...o, [path]: html });
      setDrafts((d) => (d[path] ? d : { ...d, [path]: createHistory(html) }));
      return html;
    } catch (e) {
      setError("無法讀取 " + path + "：" + e.message);
      return null;
    }
  }
  const signature = (html) => structureSignature(parsePage(html).doc);
  async function structural(mutate) {
    const before = state?.present;
    edit(mutate);
    if (!mirror || !pair || !before) return;
    const pairHtml = await ensureLoaded(pair);
    if (pairHtml === null) return;
    if (signature(before) !== signature(pairHtml)) {
      notify("另一語言頁（" + pair + "）結構不同，這次變更沒有同步過去。");
      return;
    }
    dispatch({ type: "change", update: (html) => editHtml(html, mutate), at: Date.now() }, pair);
  }
  // Typing in the preview. Returns true when the page changed, so the preview
  // knows it already shows this text and need not reload.
  function inlineEdit({ session, end, cancel, index, elementPath, changes }) {
    if (end) {
      if (state?.inline?.session !== session) return false;
      dispatch({ type: "inline-end", session, cancel });
      return cancel;
    }
    const html = state?.present;
    if (!html) return false;
    const apply = (value) => editHtml(value, (doc) => {
      const s = section(doc, index);
      return s ? applyInlineText(s, elementPath, changes) : false;
    });
    const next = apply(html);
    if (next === html) return false;
    dispatch({ type: "change", session, update: (value) => value === html ? next : apply(value), at: Date.now() });
    return true;
  }
  const api = {
    inlineEdit,
    setText: (i, path, value, page = current) =>
      edit((doc) => setText(section(doc, i), path, value), `text:${page}:${i}:${path.join(".")}`, page),
    setAttr: (i, path, name, value, page = current) =>
      edit((doc) => setAttribute(section(doc, i), path, name, value), `attr:${page}:${i}:${path.join(".")}:${name}`, page),
    setHead: (patch, page = current) => edit((doc) => writeHead(doc, patch), `head:${page}:${Object.keys(patch)[0]}`, page),
    move: (from, to) => {
      structural((doc) => moveSection(doc, from, to));
      setSelected(to);
    },
    remove: (i) => {
      structural((doc) => removeSection(doc, i));
      setSelected(Math.max(0, i - 1));
    },
    duplicate: (i) => {
      structural((doc) => duplicateSection(doc, i));
      setSelected(i + 1);
    },
    addItem: (i, containerPath, after) => structural((doc) => addItem(section(doc, i), containerPath, after)),
    removeItem: (i, containerPath, index) => structural((doc) => removeItem(section(doc, i), containerPath, index)),
    moveItem: (i, containerPath, from, to) => structural((doc) => moveItem(section(doc, i), containerPath, from, to)),
    // Presentation, not structure, but applied to the paired page as well so
    // both languages animate alike.
    setMotion: (i, value) => structural((doc) => setSectionMotion(doc, i, value)),
  };
  // Structure status for every loaded zh/en pair, recomputed from drafts.
  const pairStatus = useMemo(() => {
    if (!project) return {};
    const out = {};
    for (const path of project.pages) {
      if (path.startsWith("en/")) continue;
      const other = pairOf(path, project.pages);
      if (!other || !drafts[path] || !drafts[other]) continue;
      const same = signature(drafts[path].present) === signature(drafts[other].present);
      out[path] = same ? "same" : "diff";
      out[other] = out[path];
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, drafts]);
  async function checkPairs() {
    if (!project) return;
    setBusy(true);
    try {
      for (const path of project.pages) {
        const other = pairOf(path, project.pages);
        if (other && !path.startsWith("en/")) {
          await ensureLoaded(path);
          await ensureLoaded(other);
        }
      }
      notify("已載入所有中英文配對頁，選單中會標示結構不同的頁面。");
    } finally {
      setBusy(false);
    }
  }
  const ensurePair = () => (pair ? ensureLoaded(pair) : Promise.resolve(null));

  /* --------------------------------------- 誰也在編輯 (presence) */
  // A heartbeat every 30 seconds while the tab is visible, with the page
  // being edited; the answer lists the others seen in the last 90 seconds.
  const [others, setOthers] = useState([]);
  useEffect(() => {
    if (!cloudSiteId || typeof document === "undefined") return;
    let alive = true;
    const beat = () => {
      if (document.visibilityState === "hidden") return;
      cloudCalls
        .presence(cloudSiteId, current || null)
        .then((r) => alive && setOthers(r.others || []))
        .catch(() => {});
    };
    beat();
    const timer = setInterval(beat, 30000);
    document.addEventListener("visibilitychange", beat);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", beat);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudSiteId, current]);
  useEffect(() => {
    if (!cloudSiteId) return;
    return () => {
      cloudCalls.presence(cloudSiteId, null, true).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudSiteId]);

  /* -------------------------------------------- 在頁面上留言 (comments) */
  const [comments, setComments] = useState([]);
  const loadComments = () =>
    cloudSiteId
      ? cloudCalls
          .comments(cloudSiteId)
          .then((r) => setComments(r.comments || []))
          .catch(() => {})
      : Promise.resolve();
  useEffect(() => {
    if (!cloudSiteId) return setComments([]);
    loadComments();
    const timer = setInterval(() => document.visibilityState !== "hidden" && loadComments(), 60000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudSiteId]);
  const commentApi = {
    list: comments,
    reload: loadComments,
    add: async (body) => {
      await cloudCalls.addComment(cloudSiteId, body);
      await loadComments();
    },
    resolve: async (id, resolved = true) => {
      await cloudCalls.resolveComment(cloudSiteId, id, resolved);
      await loadComments();
    },
    remove: async (id) => {
      await cloudCalls.deleteComment(cloudSiteId, id);
      await loadComments();
    },
  };

  /* ------------------------------------------- 中英不同步 (pairSync.js) */
  const isEn = (path) => path.startsWith("en/");
  // Compared with the published version of both pages, read once per page.
  const publishedCache = useRef({});
  const [syncTick, setSyncTick] = useState(0);
  async function publishedHtml(path) {
    if (!cloudSiteId) return null;
    if (!(path in publishedCache.current)) publishedCache.current[path] = cloudCalls.readPublished(cloudSiteId, path).catch(() => null);
    return publishedCache.current[path];
  }
  const dismissKey = cloudSiteId ? "labsite.sync.dismissed." + cloudSiteId : null;
  const readDismissed = () => {
    try {
      return new Set(JSON.parse(localStorage.getItem(dismissKey) || "[]"));
    } catch {
      return new Set();
    }
  };
  const itemKey = (zh, x) => [zh, x.section, x.behind, x.hash].join("|");
  // zh page → its out-of-sync sections (each with zh, en paths), minus 不用改.
  async function syncFor(zhPath, version) {
    const enPath = pairOf(zhPath, version?.paths || project.pages);
    if (!cloudSiteId || !enPath || isEn(zhPath)) return [];
    const read = version ? (path) => version.text.get(path) : ensureLoaded;
    const base = version?.base || publishedHtml;
    const [zhNow, enNow, zhBase, enBase] = await Promise.all([read(zhPath), read(enPath), base(zhPath), base(enPath)]);
    const dismissed = readDismissed();
    return outOfSync({ zhNow, zhBase, enNow, enBase })
      .filter((x) => !dismissed.has(itemKey(zhPath, x)))
      .map((x) => ({ ...x, zh: zhPath, en: enPath }));
  }
  // The pair being edited, checked again shortly after each change.
  const [sync, setSync] = useState([]);
  const zhOfCurrent = current && project ? (isEn(current) ? pairOf(current, project.pages) : current) : null;
  const syncSource = zhOfCurrent ? [drafts[zhOfCurrent]?.present, drafts[pairOf(zhOfCurrent, project.pages) || ""]?.present] : [];
  useEffect(() => {
    if (!zhOfCurrent || !cloudSiteId) return setSync([]);
    let alive = true;
    const t = setTimeout(() => {
      syncFor(zhOfCurrent)
        .then((items) => alive && setSync(items))
        .catch(() => alive && setSync([]));
    }, 600);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zhOfCurrent, syncSource[0], syncSource[1], syncTick, cloudSiteId]);
  function dismissSync(item) {
    if (!dismissKey) return;
    const all = readDismissed();
    all.add(itemKey(item.zh, item));
    try {
      localStorage.setItem(dismissKey, JSON.stringify([...all].slice(-300)));
    } catch {
      /* private window */
    }
    setSyncTick((n) => n + 1);
  }
  // Every pair touched since the last publish (paths from 待發布), for 發布前檢查.
  async function syncReport(paths, version) {
    const available = version?.paths || project.pages;
    const zhPages = [...new Set(paths.filter((x) => /\.html?$/i.test(x)).map((x) => (isEn(x) ? pairOf(x, available) : x)).filter(Boolean))];
    const out = [];
    for (const zh of zhPages) if (available.includes(zh)) out.push(...(await syncFor(zh, version)));
    return out;
  }

  /* ---------------------------------------------------- section library */
  // The snippet file for a page's language; English pages fall back to the
  // Chinese snippet (new content arrives in the original language, as with items).
  const snippetFile = (entry, path) => (isEn(path) && entry.en ? entry.en : entry.file);
  async function readSnippet(entry, path) {
    const file = snippetFile(entry, path);
    try {
      return await project.source.readText(file);
    } catch (e) {
      // An optional English file that does not exist: use the Chinese one.
      if (file !== entry.file) return project.source.readText(entry.file);
      throw e;
    }
  }
  async function insertFromLibrary(entry, afterIndex) {
    if (!project || !current || !state) return false;
    const before = state.present;
    let html;
    try {
      html = await readSnippet(entry, current);
    } catch (e) {
      setError("讀不到元件「" + entry.name + "」：" + e.message);
      return false;
    }
    let ok = false;
    const page = current;
    editHtml(before, (doc) => (ok = insertSection(doc, afterIndex, html, page)));
    if (!ok) {
      setError("元件「" + entry.name + "」不是單一個 <section>，無法插入。");
      return false;
    }
    edit((doc) => insertSection(doc, afterIndex, html, page));
    setSelected(afterIndex + 1);
    setFocus(null);
    if (mirror && pair) {
      const pairHtml = await ensureLoaded(pair);
      if (pairHtml !== null && signature(before) === signature(pairHtml)) {
        const other = await readSnippet(entry, pair).catch(() => html);
        dispatch({ type: "change", update: (h) => editHtml(h, (doc) => insertSection(doc, afterIndex, other, pair)), at: Date.now() }, pair);
      } else if (pairHtml !== null) notify("另一語言頁（" + pair + "）結構不同，新區塊只加在這一頁。");
    }
    return true;
  }
  // Saves the section at `index` (and, when the paired page lines up, its other
  // language) into the site's library as one version.
  async function addToLibrary(index, { name, category, description = "" }) {
    if (!project?.source.writable || !current || !state) return false;
    const label = String(name || "").trim();
    if (!label) return false;
    const id = "custom-" + Date.now().toString(36);
    const zhPage = isEn(current) ? pair : current;
    const enPage = isEn(current) ? current : pair;
    const snippets = {};
    const take = (path) => {
      const html = path === current ? state.present : draftsRef.current[path]?.present;
      return html ? sectionSnippet(parsePage(html).doc, index, path) : null;
    };
    const aligned = pair && draftsRef.current[pair] && signature(state.present) === signature(draftsRef.current[pair].present);
    if (zhPage && (zhPage === current || aligned)) snippets.zh = take(zhPage);
    if (enPage && (enPage === current || aligned)) snippets.en = take(enPage);
    const entry = { id, name: label.slice(0, 40), category: String(category || "我的元件").trim().slice(0, 20) || "我的元件", description };
    if (!snippets.zh) {
      // Only an English page: store it as the main file.
      snippets.zh = snippets.en;
      delete snippets.en;
      entry.en = false;
    } else if (!snippets.en) entry.en = false;
    let manifest = { version: 1, sections: [] };
    try {
      const raw = JSON.parse(await project.source.readText(LIBRARY_PATH));
      if (raw && raw.version === 1 && Array.isArray(raw.sections)) manifest = raw;
    } catch {
      /* first entry: new manifest */
    }
    manifest.sections.push(entry);
    const files = [
      { path: snippetPath(id), text: snippets.zh },
      ...(snippets.en ? [{ path: snippetPath(id, "en"), text: snippets.en }] : []),
      { path: LIBRARY_PATH, text: JSON.stringify(manifest, null, 2) + "\n" },
    ];
    setBusy(true);
    try {
      await project.source.writeFiles(files, "加入元件庫：" + entry.name);
      setLibrary(await loadLibrary(project.source));
      notify("已把「" + entry.name + "」加入元件庫，之後在任何頁面都能插入。");
      if (project.source.kind === "cloud") refreshCloud();
      return true;
    } catch (e) {
      setError("加入元件庫失敗：" + e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  // Picked or dropped image: scaled and re-encoded in the browser, named after
  // its content, staged, and written with the page that references it.
  async function replaceImage(i, path, file, page = current) {
    const source = project?.source;
    if (!source?.writable) {
      setError("目前來源無法寫入圖片，請改用資料夾或開發伺服器模式。");
      return false;
    }
    let img;
    try {
      img = await prepareImage(file);
    } catch (e) {
      setError(e.message); // stays on screen, unlike a toast
      return false;
    }
    invalidatePreviewCache(cache.current, img.path);
    setStaged((st) => ({ ...st, [img.path]: { file: img.blob, page } }));
    api.setAttr(i, path, "src", relFrom(page, img.path), page);
    notify(
      img.converted
        ? `圖片已縮成 ${img.width}×${img.height}、${formatBytes(img.after)}（原本 ${formatBytes(img.before)}），保存頁面時會一起寫入。`
        : `圖片已放入 ${img.path}，保存頁面時會一起寫入。`,
    );
    return true;
  }
  /* ------------------------------------------------------- cloud album */
  const albums = useMemo(() => (albumsFile ? parseAlbums(albumsFile.text) : null), [albumsFile]);
  function setAlbums(update) {
    setAlbumsFile((f) => (f ? { ...f, text: serializeAlbums(update(parseAlbums(f.text))) } : f));
  }
  // Photos for one album: compressed, staged under assets/albums/, listed in
  // the album (in the order picked) and saved with 保存相簿.
  async function addPhotosToAlbum(albumId, files) {
    if (!project?.source.writable) return 0;
    const added = [];
    const failed = [];
    setBusy(true);
    try {
      for (const file of files) {
        try {
          const img = await prepareImage(file);
          const path = albumAssetPath(img.path);
          invalidatePreviewCache(cache.current, path);
          setStaged((st) => ({ ...st, [path]: { file: img.blob, page: ALBUMS_PATH } }));
          added.push({ src: path, caption: defaultCaption(file) });
        } catch (e) {
          failed.push(e.message);
        }
      }
    } finally {
      setBusy(false);
    }
    if (added.length)
      setAlbums((d) => ({ ...d, albums: d.albums.map((a) => (a.id === albumId ? { ...a, photos: [...a.photos, ...added] } : a)) }));
    if (failed.length) setError(failed[0] + (failed.length > 1 ? `（另有 ${failed.length - 1} 張也無法加入）` : ""));
    else if (added.length) notify(`已加入 ${added.length} 張照片，按「保存相簿」後才會存起來。`);
    return added.length;
  }
  // 素材庫: a generated SVG goes into the site with the page being edited, or
  // with the albums when added to one.
  function stageLibraryAsset(path, svg, { album = null, caption = "" } = {}) {
    invalidatePreviewCache(cache.current, path);
    setStaged((st) => ({ ...st, [path]: { file: svg, page: album ? ALBUMS_PATH : current } }));
    if (album) {
      setAlbums((d) => ({
        ...d,
        albums: d.albums.map((a) => (a.id === album && !a.photos.some((x) => x.src === path) ? { ...a, photos: [...a.photos, { src: path, caption }] } : a)),
      }));
      notify(`已把「${caption}」加到相簿，按「保存相簿」後才會存起來。`);
    }
    return path;
  }
  // The blocks' script and stylesheet, when the site does not have this
  // version yet. → [{ path, text }]
  async function missingRuntime() {
    const out = [];
    for (const [path, text] of Object.entries(RUNTIME_FILES)) {
      const now = staged[path]?.file ?? (await project.source.readText(path).catch(() => null));
      if (now !== text) out.push({ path, text });
    }
    return out;
  }
  // Newer runtime files go out with the page; the preview must stop using its cached copies.
  function stageRuntime(files, page) {
    for (const f of files) {
      invalidatePreviewCache(cache.current, f.path);
      setStaged((st) => ({ ...st, [f.path]: { file: f.text, page } }));
    }
  }
  async function saveAlbums() {
    if (!project) return false;
    return commitFiles({ albums: albumsDirty, site: siteDirty, extra: albumsDirty ? await missingRuntime() : [] });
  }
  // Inserts 單張照片 or 相簿展示 after section `afterIndex` of this page.
  async function insertBlock(afterIndex, kind, opts) {
    const page = current;
    const html =
      kind === "album"
        ? albumBlock({ ...opts, pagePath: page })
        : kind === "text"
          ? textBlock(opts)
          : kind === "catalog"
            ? blockById(opts.id).html(opts)
            : kind === "embed"
              ? embedBlock(opts)
              : photoBlock(opts);
    edit((doc) => {
      if (!insertSection(doc, afterIndex, html, page)) return;
      ensureBlockAssets(doc, page);
      // Content written for the block (AI 助手) goes in before the heading takes the page's style.
      if (opts?.fill) opts.fill(sectionElements(doc)[afterIndex + 1]);
      // Dress the new heading like the page's own section headings.
      const kicker =
        kind === "catalog" ? blockById(opts.id).kicker : kind === "album" ? "GALLERY" : kind === "embed" ? (opts.kind === "map" ? "LOCATION" : "VIDEO") : "";
      adoptHeading(doc, sectionElements(doc)[afterIndex + 1], { kicker });
    }, "insert:" + Date.now());
    setSelected(afterIndex + 1);
    setFocus(null);
    stageRuntime(await missingRuntime(), page);
    const label =
      kind === "album" ? "相簿展示" : kind === "text" ? "標題與文字" : kind === "catalog" ? blockById(opts.id).name : kind === "embed" ? (opts.kind === "map" ? "地圖" : "影片") : "照片";
    if (!opts?.quiet) notify(`已插入「${label}」，在右邊改內容。`);
    return true;
  }
  // 按鈕動態 on one button or link; the effects live in css/labsite-blocks.css.
  async function setButtonMotion(index, path, fx) {
    const page = current;
    edit((doc) => {
      const s = sectionElements(doc)[index];
      if (!s || !setButtonFx(s, path, fx)) return false;
      if (fx) ensureBlockAssets(doc, page, { script: false });
    }, "fx:" + index + ":" + path.join("."));
    if (fx) stageRuntime(await missingRuntime(), page);
  }
  // 進場動畫 for any section (sites without the template's own motion system).
  async function setEntrance(index, value) {
    const page = current;
    edit((doc) => {
      const s = sectionElements(doc)[index];
      if (!s) return;
      if (value) {
        s.setAttribute("data-ls-anim", value);
        ensureBlockAssets(doc, page);
      } else s.removeAttribute("data-ls-anim");
    }, "anim:" + index);
    if (value) stageRuntime(await missingRuntime(), page);
  }

  /* ---------------------------------------------------------- text size */
  const textSize = theme
    ? { available: true, pct: readTextSize(theme.text), file: THEME_PATH }
    : textCss
      ? { available: true, pct: readTextSize(textCss.text), file: textCss.path }
      : { available: false, pct: 100 };
  function setTextSize(pct) {
    if (theme) setThemeState((t) => ({ ...t, text: writeTextSize(t.text, pct) }));
    else setTextCss((c) => (c ? { ...c, text: writeTextSize(c.text, pct) } : c));
  }

  /* ------------------------------------------------------------ colours */
  // Sites whose stylesheet keeps its colours in :root variables (no theme.css).
  const palette = useMemo(() => (textCss ? readPalette(stripPreview(textCss.original)) : null), [textCss?.original]);
  function previewColors(seed) {
    if (!palette?.primary) return;
    setColorSeed(seed);
    const map = recolorMap(palette, seed);
    setTextCss((c) => (c ? { ...c, text: writePreview(c.text, map) } : c));
  }
  function clearColorPreview() {
    setColorSeed(null);
    setTextCss((c) => (c ? { ...c, text: stripPreview(c.text) } : c));
  }
  // Rewrites every saved text file with a colour map, as one version.
  async function recolorSite(map, message) {
    const source = project?.source;
    if (!source?.writable || !Object.keys(map).length) return false;
    const otherChanges = dirtyPages.length || siteDirty || albumsDirty || (textCss && stripPreview(textCss.text) !== textCss.original) || (theme && theme.text !== theme.original);
    if (otherChanges) {
      setError("請先保存或還原其他修改（頁面、文字大小、相簿…），再套用配色。");
      return false;
    }
    setBusy(true);
    try {
      const files = [];
      for (const f of (await source.listFiles("")).filter((x) => TEXT_FILE.test(x.path) && x.path !== COLORS_FILE)) {
        const text = await source.readText(f.path).catch(() => null);
        if (text === null) continue;
        const r = applyColorMap(text, map);
        if (r.count) files.push({ path: f.path, text: r.text, count: r.count });
      }
      const record = colorsRecord(colorRecord, palette);
      if (record !== colorRecord) files.push({ path: COLORS_FILE, text: JSON.stringify(record, null, 2) + "\n" });
      const total = files.reduce((n, f) => n + (f.count || 0), 0);
      await source.writeFiles(files.map(({ path, text }) => ({ path, text })), message);
      setBusy(false);
      await openSource(source, current);
      notify(`已在 ${files.length} 個檔案換了 ${total} 處顏色並保存。` + (source.kind === "cloud" ? "按「發布」後網站才會更新。" : ""));
      if (source.kind === "cloud") refreshCloud();
      return true;
    } catch (e) {
      setError("套用配色失敗：" + e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const applyColors = () => (colorSeed ? recolorSite(recolorMap(palette, colorSeed), "配色：主色改成 " + colorSeed) : false);
  const restoreColors = () => (colorRecord ? recolorSite(restoreMap(colorRecord, palette), "配色：恢復原本的顏色") : false);

  /* ----------------------------------------------------------- relocate */
  // Site moved to a new address: find, then replace, old addresses in every
  // saved text file. Only with nothing unsaved, so the result is one clean
  // version and the open pages can simply be reloaded afterwards.
  async function planAddresses(pairs) {
    const source = project?.source;
    if (!source?.listFiles) throw new Error("這個來源無法列出檔案。");
    const files = [];
    for (const f of (await source.listFiles("")).filter((x) => TEXT_FILE.test(x.path)))
      files.push({ path: f.path, text: await source.readText(f.path).catch(() => null) });
    return planRelocation(files, pairs);
  }
  async function replaceAddresses(pairs) {
    if (!project?.source.writable) return null;
    if (anyDirty) {
      setError("請先保存或還原目前的修改，再更換網址。");
      return null;
    }
    setBusy(true);
    try {
      const plan = await planAddresses(pairs);
      if (!plan.length) {
        notify("沒有找到要更換的網址。");
        return plan;
      }
      const total = plan.reduce((n, f) => n + f.count, 0);
      await project.source.writeFiles(
        plan.map((f) => ({ path: f.path, text: f.text })),
        `更換網址：${pairs.map((x) => x.from + " → " + x.to).join("；")}（${plan.length} 個檔案、${total} 處）`.slice(0, 200),
      );
      setBusy(false);
      await openSource(project.source, current);
      notify(`已在 ${plan.length} 個檔案更換 ${total} 處網址並保存。` + (project.source.kind === "cloud" ? "按「發布」後網站才會更新。" : ""));
      if (project.source.kind === "cloud") refreshCloud();
      return plan;
    } catch (e) {
      setError("更換網址失敗：" + e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------ menu & pages */
  // Menu edits are drafts (saved with 保存選單 or 全部保存); adding and
  // deleting a page change several files at once and are saved right away as
  // one version, with nothing else unsaved.
  const navLabels = useMemo(() => new Map(navPages(nav).map((x) => [x.page, x])), [nav]);
  const labelOf = (path) => {
    const x = navLabels.get(path.replace(/^en\//, ""));
    const name = x ? (path.startsWith("en/") ? x.en || x.zh : x.zh) : "";
    return name || pageLabel(path);
  };
  function setNavRaw(raw) {
    if (!navFile) return;
    if (navInData)
      setSiteData((s) => {
        const text = writeNav(s.text, readNav(s.text, navFile.spec), raw);
        return { ...s, text, fields: readSiteFields(text).fields };
      });
    else setNavFile((f) => ({ ...f, text: writeNav(f.text, readNav(f.text, f.spec), raw) }));
  }
  const navEdit = (fn) => {
    if (!nav?.ok) return false;
    try {
      setNavRaw(fn(nav));
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };
  const menu = {
    rename: (path, labels) => navEdit((n) => navRenameRaw(n, path, labels)),
    remove: (path) => navEdit((n) => navRemoveRaw(n, path)),
    move: (path, to) => navEdit((n) => navMoveRaw(n, path, to)),
    addGroup: (labels) =>
      navEdit((n) => navAddGroupRaw(n, { id: slugFor(labels.en || labels.zh, navItems(n).map((x) => x.id)) + "-group", ...labels })),
    // An existing page that is not in the menu yet, named after its banner.
    addPage: async (page) => {
      if (!nav?.ok) return false;
      const heading = async (path) => {
        const html = draftsRef.current[path]?.present ?? (await project.source.readText(path).catch(() => ""));
        const doc = html ? parsePage(html).doc : null;
        return (doc?.querySelector("h1")?.textContent || doc?.title || "").replace(/\s+/g, " ").trim().split(/[｜|]/)[0].trim();
      };
      const zhName = (await heading(page)) || pageLabel(page);
      const enPath = pairOf(page, project.pages);
      const enName = (enPath && (await heading(enPath))) || zhName;
      return navEdit((n) => navAddPage(n, { id: page.replace(/\.html$/, ""), zh: zhName, en: enName }));
    },
  };
  const today = () => new Date().toISOString().slice(0, 10);
  // Pages whose menu name changed take the new name in their title and
  // banner too (pages with unsaved edits are left alone and reported).
  async function saveNav() {
    if (!project || !nav?.ok || !navDirty) return false;
    const before = readNav(navOriginal, navFile.spec);
    const old = new Map(navPages(before).map((x) => [x.page, x]));
    const extra = [];
    const skipped = [];
    for (const x of navPages(nav)) {
      const o = old.get(x.page);
      if (!o) continue;
      for (const [path, oldName, name] of [
        [x.page, o.zh, x.zh],
        ["en/" + x.page, o.en, x.en],
      ]) {
        if (!oldName || oldName === name || !project.pages.includes(path)) continue;
        if (dirtyPages.includes(path)) {
          skipped.push(labelOf(path));
          continue;
        }
        const html = draftsRef.current[path]?.present ?? (await project.source.readText(path).catch(() => null));
        if (html === null) continue;
        const next = renamePage(html, { oldName, name });
        if (next !== html) extra.push({ path, text: next });
      }
    }
    const ok = await commitFiles({ site: navInData, nav: !navInData, extra });
    if (ok) {
      for (const f of extra) {
        invalidatePreviewCache(cache.current, f.path);
        setOriginals((o) => (f.path in o ? { ...o, [f.path]: f.text } : o));
        setDrafts((d) => (d[f.path] ? { ...d, [f.path]: createHistory(f.text) } : d));
      }
      if (skipped.length) notify("選單已保存。「" + skipped.join("、") + "」有未保存的修改，標題沒有跟著改名。");
    }
    return ok;
  }
  function guardStructure(what) {
    if (!project?.source.writable || !nav?.ok) {
      setError(nav && !nav.ok ? nav.error : "這個網站的選單無法自動編輯。");
      return false;
    }
    if (anyDirty) {
      setError("請先保存或還原目前的修改，再" + what + "。");
      return false;
    }
    return true;
  }
  // New page from a base page: { zh, en, base, blank, parent, index }.
  async function createPage({ zh, en = "", base, blank = true, parent = null, index = null }) {
    zh = String(zh || "").trim();
    en = String(en || "").trim();
    if (!zh || !guardStructure("新增頁面")) return null;
    const source = project.source;
    const basePath = base && project.pages.includes(base) && !base.startsWith("en/") ? base : "index.html";
    const slug = slugFor(en || zh, project.pages);
    const zhPath = slug + ".html";
    const baseEn = pairOf(basePath, project.pages);
    const enPath = baseEn ? "en/" + zhPath : null;
    const label = navLabels.get(basePath);
    setBusy(true);
    try {
      const files = [];
      files.push({
        path: zhPath,
        text: makePage(await source.readText(basePath), {
          basePath,
          newPath: zhPath,
          name: zh,
          otherName: en || zh,
          lang: "zh",
          siteLabel: label?.zh,
          blank,
          blockHtml: textBlock({ title: "標題", text: "在這裡輸入內容。" }),
          placeholder: { lede: "在這裡寫一句這一頁的介紹。", description: zh },
        }),
      });
      if (enPath)
        files.push({
          path: enPath,
          text: makePage(await source.readText(baseEn), {
            basePath: baseEn,
            newPath: enPath,
            name: en || zh,
            otherName: zh,
            lang: "en",
            siteLabel: label?.en,
            blank,
            blockHtml: textBlock({ title: "Heading", text: "Write your content here." }),
            placeholder: { lede: "A short introduction to this page.", description: en || zh },
          }),
        });
      files.push({ path: navFile.spec.path, text: writeNav(navText, nav, navAddPage(nav, { id: slug, zh, en: en || zh }, parent, index)) });
      const sitemap = await source.readText("sitemap.xml").catch(() => null);
      if (sitemap !== null) {
        const next = sitemapAdd(sitemap, basePath, zhPath, today());
        if (next !== sitemap) files.push({ path: "sitemap.xml", text: next });
      }
      if (blank) for (const f of await missingRuntime()) files.push(f);
      await source.writeFiles(files, "新增頁面：" + zh);
      setBusy(false);
      await openSource(source, zhPath);
      notify(`已新增「${zh}」（${zhPath}${enPath ? "，含英文版" : ""}）並放進選單。` + (source.kind === "cloud" ? "按「發布」後網站才會出現。" : ""));
      if (source.kind === "cloud") refreshCloud();
      return zhPath;
    } catch (e) {
      setError("新增頁面失敗：" + e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  // Pages (both languages) that link to a page and would end up with a dead link.
  async function pageLinks(page) {
    if (!project) return [];
    const zhPath = page.replace(/^en\//, "");
    const enPath = pairOf(zhPath, project.pages);
    const texts = {};
    for (const p of project.pages) texts[p] = draftsRef.current[p]?.present ?? (await project.source.readText(p).catch(() => ""));
    const found = new Set([...linksTo(texts, zhPath), ...(enPath ? linksTo(texts, enPath) : [])]);
    found.delete(zhPath);
    if (enPath) found.delete(enPath);
    return [...found];
  }
  async function deletePage(page) {
    const zhPath = page.replace(/^en\//, "");
    if (zhPath === "index.html" || !guardStructure("刪除頁面")) return false;
    const source = project.source;
    const enPath = pairOf(zhPath, project.pages);
    const name = labelOf(zhPath);
    setBusy(true);
    try {
      const files = [{ path: zhPath, delete: true }];
      if (enPath) files.push({ path: enPath, delete: true });
      const raw = navDropPage(nav, zhPath);
      const navNext = writeNav(navText, nav, raw);
      if (navNext !== navText) files.push({ path: navFile.spec.path, text: navNext });
      const sitemap = await source.readText("sitemap.xml").catch(() => null);
      if (sitemap !== null) {
        const next = sitemapRemove(sitemap, zhPath);
        if (next !== sitemap) files.push({ path: "sitemap.xml", text: next });
      }
      await source.writeFiles(files, "刪除頁面：" + name);
      setBusy(false);
      await openSource(source, current === zhPath || current === enPath ? "index.html" : current);
      notify(`已刪除「${name}」。` + (source.kind === "cloud" ? "按「發布」後網站才會更新；之後仍可在「版本紀錄」還原。" : ""));
      if (source.kind === "cloud") refreshCloud();
      return true;
    } catch (e) {
      setError("刪除頁面失敗：" + e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Before publishing: every page (unsaved drafts included) checked for
  // template leftovers and broken links (publishCheck.js).
  // changed: paths changed since the last publish (待發布) plus unsaved
  // pages; those also get the 中英不同步 and outside-link checks.
  // withDesign: false skips the 設計規範 checks (the getting-started list,
  // which re-runs on every edit, does not need them).
  async function inspectSite(changed = [], { withDesign = true, expected } = {}) {
    const source = expected ? await releaseSource(cloudSiteId, expected.draft) : project?.source;
    if (!source) return { checks: [], academics: [], changed };
    const paths = expected ? await source.listPages() : project.pages;
    const pages = await Promise.all(paths.map(async (path) => ({
      path,
      html: expected ? await source.readText(path) : draftsRef.current[path]?.present ?? (await source.readText(path).catch(() => "")),
    })));
    // The sync check and the approval card must compare the same saved
    // versions. Share each immutable read without touching editor write hashes.
    const published = new Map();
    const version = expected && {
      paths,
      text: new Map(pages.map((p) => [p.path, p.html])),
      base(path) {
        if (!expected.published) return null;
        if (!published.has(path)) published.set(path, cloudCalls.readAt(cloudSiteId, path, expected.published));
        return published.get(path);
      },
    };
    let files = null;
    let listed = [];
    if (source.listFiles) {
      const list = await source.listFiles("").catch(() => null);
      if (list?.length) {
        files = new Set(list.map((f) => f.path));
        listed = list;
      }
    }
    const design = withDesign ? await designInputs(source, pages, listed).catch(() => null) : null;
    const extra = {};
    if (cloudSiteId && changed.length) {
      const touched = new Set(changed);
      const [syncItems, dead] = await Promise.all([
        version ? syncReport([...touched], version) : syncReport([...touched]).catch(() => []),
        (async () => {
          const where = new Map(); // url → [{ page, text }]
          for (const { path, html } of pages)
            if (touched.has(path) && html)
              for (const l of externalLinks(html)) {
                if (!where.has(l.url)) where.set(l.url, []);
                where.get(l.url).push({ page: path, text: l.text });
              }
          const urls = [...where.keys()].slice(0, 100);
          const bad = [];
          for (let i = 0; i < urls.length; i += 20) {
            const r = await cloudCalls.checkLinks(cloudSiteId, urls.slice(i, i + 20)).catch(() => ({ results: [] }));
            for (const x of r.results) if (!x.ok) for (const w of where.get(x.url) || []) bad.push({ ...w, url: x.url, reason: x.reason });
          }
          return bad;
        })(),
      ]);
      const group = (list, page, example) => {
        const by = new Map();
        for (const x of list) {
          const k = page(x);
          if (!by.has(k)) by.set(k, []);
          by.get(k).push(example(x));
        }
        return [...by].map(([pg, ex]) => ({ page: pg, count: ex.length, examples: [...new Set(ex)].slice(0, 3) }));
      };
      if (syncItems.length)
        extra.sync = group(
          syncItems,
          (x) => (x.behind === "en" ? x.en : x.zh),
          (x) => (x.title ? "「" + x.title + "」" : "整頁") + (x.reason === "untranslated" ? "還有中文沒翻" : x.behind === "en" ? "英文還沒跟上" : "中文還沒跟上"),
        );
      if (dead.length) extra.deadlink = group(dead, (x) => x.page, (x) => x.text + "（" + x.reason + "）");
    }
    const siteFields = expected
      ? files?.has(SITE_DATA) ? readSiteFields(await source.readText(SITE_DATA)).fields : null
      : siteData?.fields || null;
    const checks = checkSite({ pages, files, siteFields, extra, design });
    const revisions = version ? await Promise.all(changed.filter(isPagePath).map(async (path) => ({
      path, before: await version.base(path), after: version.text.get(path) ?? null,
    }))) : [];
    return { checks, academics: revisions.length ? academicRelease(revisions) : [], changed };
  }

  async function prepublishCheck(changed, options) {
    return (await inspectSite(changed, options)).checks;
  }

  function reviewRelease({ files = [], expected }) {
    const changed = [...new Set(files.map((f) => Array.isArray(f) ? f[0] : f.path || f))];
    return inspectSite(changed, { expected });
  }

  // What the 設計規範 checks read besides the pages: the site's CSS (unsaved
  // theme edits included), file sizes, and the members page's roles and
  // photo shapes (read from the image headers, at most 24 photos).
  /* ----------------------------------------------------------- 一鍵修正 */
  // What the editor can fix on its own (autofix.js), found on every page:
  // { typeset, pdf: [{ page, count, examples }], big: [{ path, size, pages }],
  //   members: { page, shape, photos: [{ path, w, h }] } | null, noAlt: [{ path, pages }], sizes }
  async function autoFixPlan() {
    const source = project?.source;
    if (!source) return null;
    const listed = source.listFiles ? await source.listFiles("").catch(() => []) : [];
    const sizes = new Map(listed.map((f) => [f.path, f.size]));
    const pages = await Promise.all(project.pages.map(async (path) => ({ path, html: draftsRef.current[path]?.present ?? (await source.readText(path).catch(() => "")) })));
    const typeset = [];
    const pdf = [];
    const uses = new Map(); // image path → { pages: Set, noAlt: Set }
    for (const { path, html } of pages) {
      if (!html) continue;
      const doc = parsePage(html).doc;
      if (!path.startsWith("en/")) {
        const t = typesetChanges(doc);
        if (t.length) typeset.push({ page: path, count: t.length, examples: t.slice(0, 3).map((x) => ({ before: x.before.trim().slice(0, 40), after: x.after.trim().slice(0, 40) })) });
      }
      const links = pdfLinks(doc, path, sizes);
      if (links.length) pdf.push({ page: path, count: links.length, examples: links.slice(0, 3).map((x) => ({ before: x.before, after: x.after })) });
      for (const img of doc.querySelectorAll("img[src]")) {
        const src = img.getAttribute("src") || "";
        if (/^(data:|https?:|\/\/)/.test(src)) continue;
        const at = resolveLink(path, src);
        if (!at) continue;
        if (!uses.has(at)) uses.set(at, { pages: new Set(), noAlt: new Set() });
        uses.get(at).pages.add(path);
        if (img.getAttribute("alt") === null) uses.get(at).noAlt.add(path);
      }
    }
    const big = [...uses]
      .filter(([at]) => /\.(jpe?g|png|webp)$/i.test(at) && (sizes.get(at) || 0) > 800 * 1024)
      .map(([at, u]) => ({ path: at, size: sizes.get(at), pages: [...u.pages] }));
    const noAlt = [...uses].filter(([, u]) => u.noAlt.size).map(([at, u]) => ({ path: at, pages: [...u.noAlt] }));
    let members = null;
    const mp = pages.find((x) => !x.path.startsWith("en/") && /(^|\/)(members?|team|people)\.html?$/i.test(x.path));
    if (mp?.html && source.readBlob) {
      const doc = parsePage(mp.html).doc;
      const srcs = [...new Set([...doc.querySelectorAll("section img[src]")].map((img) => resolveLink(mp.path, img.getAttribute("src") || "")).filter((x) => x && !/\.(svg|gif)$/i.test(x)))].slice(0, 40);
      const photos = (await Promise.all(srcs.map(async (path) => ({ path, ...((await photoSize(source, path, sizes.get(path))) || {}) })))).filter((x) => x.w);
      if (photos.length >= 3) {
        const shape = targetShape(photos);
        const off = photos.filter((x) => offShape(x, shape.ratio)).map((x) => ({ ...x, pages: [...(uses.get(x.path)?.pages || [mp.path])] }));
        if (off.length) members = { page: mp.path, shape, photos: off };
      }
    }
    return { typeset, pdf, big, members, noAlt, sizes };
  }
  async function photoSize(source, path, size) {
    const key = path + ":" + (size ?? "");
    if (imageDims.current.has(key)) return imageDims.current.get(key);
    const blob = (staged[path]?.file || (await source.readBlob(path).catch(() => null))) ?? null;
    const dims = blob && blob.slice ? imageSize(new Uint8Array(await blob.slice(0, 65536).arrayBuffer())) : null;
    imageDims.current.set(key, dims);
    return dims;
  }
  async function fixTypeset(pagesToFix) {
    for (const page of pagesToFix) if ((await ensureLoaded(page)) !== null) edit(applyTypeset, undefined, page);
  }
  async function fixPdfLabels(pagesToFix, sizes) {
    for (const page of pagesToFix) if ((await ensureLoaded(page)) !== null) edit(applyPdfLabels(page, sizes), undefined, page);
  }
  // A new version of a photo (smaller or cropped) replaces it on every page
  // that shows it; the old file stays in the site's history.
  async function swapPhoto(from, file, pagesShowing) {
    const img = await prepareImage(file);
    if (img.path === from) return null;
    invalidatePreviewCache(cache.current, img.path);
    setStaged((st) => ({ ...st, [img.path]: { file: img.blob, page: pagesShowing[0] } }));
    for (const page of pagesShowing) if ((await ensureLoaded(page)) !== null) edit(replaceImageSrc(page, from, img.path), undefined, page);
    return img;
  }
  async function readPhoto(path) {
    const blob = staged[path]?.file || (await project.source.readBlob(path));
    const name = path.split("/").pop();
    return new File([blob], name, { type: blob.type || (/\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg") });
  }
  async function shrinkPhoto(path, pagesShowing) {
    return swapPhoto(path, await readPhoto(path), pagesShowing);
  }
  async function cropPhoto(path, ratio, pagesShowing) {
    const file = await readPhoto(path);
    const bitmap = await createImageBitmap(file);
    const box = cropBox(bitmap.width, bitmap.height, ratio);
    const canvas = Object.assign(document.createElement("canvas"), { width: box.w, height: box.h });
    canvas.getContext("2d").drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("這張照片沒辦法裁切。");
    return swapPhoto(path, new File([blob], file.name.replace(/\.[a-z0-9]+$/i, "") + ".jpg", { type: "image/jpeg" }), pagesShowing);
  }
  // AI alt text for one photo, written on every page that shows it without one
  // (English pages get the English text).
  async function altForPhoto(path, pagesShowing) {
    const r = await describePhoto(path);
    for (const page of pagesShowing) if ((await ensureLoaded(page)) !== null) edit(setMissingAlt(page, path, page.startsWith("en/") ? r.alt_en || r.alt : r.alt), undefined, page);
    return r;
  }

  const imageDims = useRef(new Map()); // path:size → { w, h } (photos do not change in place)
  async function designInputs(source, pages, listed) {
    const cssPaths = listed.filter((f) => /\.css$/i.test(f.path) && !/(^|\/)(vendor|lib|node_modules)\//.test(f.path)).map((f) => f.path).slice(0, 12);
    const styles = await Promise.all(cssPaths.map(async (path) => ({ path, text: source.ref ? await source.readText(path) : draftsRef.current[path]?.present ?? (await source.readText(path).catch(() => "")) })));
    let members = null;
    const mp = pages.find((x) => !x.path.startsWith("en/") && /(^|\/)(members?|team|people)\.html?$/i.test(x.path));
    if (mp?.html) {
      const doc = parsePage(mp.html).doc;
      const roles = memberLists(doc).current.flatMap((l) => l.items.map((i) => i.role).filter(Boolean));
      const srcs = [...new Set([...doc.querySelectorAll("section img")].map((img) => img.getAttribute("src") || "").filter((x) => x && !/^(data:|https?:)/.test(x)))].slice(0, 24);
      const dims = source.readBlob
        ? await Promise.all(
            srcs.map(async (src) => {
              const path = resolveLink(mp.path, src);
              if (!path) return null;
              const key = (source.ref || "") + ":" + path + ":" + (listed.find((f) => f.path === path)?.size ?? "");
              if (imageDims.current.has(key)) return imageDims.current.get(key);
              const blob = await source.readBlob(path).catch(() => null);
              const dims = blob ? imageSize(new Uint8Array(await blob.slice(0, 65536).arrayBuffer())) : null;
              imageDims.current.set(key, dims);
              return dims;
            }),
          )
        : [];
      members = { page: mp.path, roles, dims: dims.filter(Boolean) };
    }
    return { styles, sizes: listed, members };
  }

  /* --------------------------------------------------------------- news */
  // The latest news listed in js/data.js (FALLBACK_NEWS). A site that still
  // reads a Google Sheet (CONFIG.SHEET_ID) shows that sheet instead, so the
  // panel first offers to copy the sheet in and stop reading it.
  const news = useMemo(() => (siteData ? readNews(siteData.text) : null), [siteData]);
  function setNewsItems(items) {
    setSiteData((s) => {
      const text = writeNews(s.text, items);
      return { ...s, text, fields: readSiteFields(text).fields };
    });
  }
  // Copies the site's Google Sheet(s) into js/data.js now (the hourly job on
  // LabSite Cloud does the same on its own): news, and key events if any.
  async function importSheetNews() {
    if (!news?.ok || !news.sheetId || !siteData) return false;
    setBusy(true);
    try {
      const moved = await moveOffSheets(siteData.text);
      if (!moved?.text || moved.news == null) throw new Error(moved?.errors?.join("；") || "試算表裡沒有消息。");
      const text = moved.text;
      setSiteData((s) => ({ ...s, text, fields: readSiteFields(text).fields }));
      notify(
        `已從試算表搬進 ${moved.news} 則消息${moved.events ? `、${moved.events} 則重要活動` : ""}。確認無誤後${project?.source.kind === "cloud" ? "" : "按「保存消息」，再"}按「發布」。`,
      );
      return true;
    } catch (e) {
      setError("沒辦法讀取 Google 試算表：" + e.message + " 系統之後會再自動試一次。");
      return false;
    } finally {
      setBusy(false);
    }
  }
  // Keeps the news already in js/data.js and stops reading the sheet.
  function detachNewsSheet() {
    setSiteData((s) => {
      const text = detachSheet(s.text);
      return { ...s, text, fields: readSiteFields(text).fields };
    });
  }

  /* -------------------------------------------------------------- album */
  // The activity photos listed in js/data.js (LOCAL_PHOTOS). New photos are
  // compressed like any image, staged under assets/gallery/, and written
  // together with js/data.js when the album is saved.
  const album = useMemo(() => (siteData ? readAlbum(siteData.text) : null), [siteData]);
  function setAlbumPhotos(photos) {
    setSiteData((s) => {
      const text = writeAlbum(s.text, photos);
      return { ...s, text, fields: readSiteFields(text).fields };
    });
  }
  // opts.caption: one caption for all of them (活動快報), instead of the file name or date.
  async function addAlbumPhotos(files, opts = {}) {
    if (!project?.source.writable || !album?.ok) return 0;
    const added = [];
    const failed = [];
    setBusy(true);
    try {
      for (const file of files) {
        try {
          const img = await prepareImage(file);
          const path = albumPath(img.path);
          invalidatePreviewCache(cache.current, path);
          setStaged((st) => ({ ...st, [path]: { file: img.blob, page: SITE_DATA } }));
          added.push({ src: path, caption: opts.caption || defaultCaption(file) });
        } catch (e) {
          failed.push(e.message);
        }
      }
    } finally {
      setBusy(false);
    }
    if (added.length) {
      // Newest first, like the gallery shows them.
      setSiteData((s) => {
        const text = writeAlbum(s.text, [...added, ...readAlbum(s.text).photos]);
        return { ...s, text, fields: readSiteFields(text).fields };
      });
    }
    if (failed.length) setError(failed[0] + (failed.length > 1 ? `（另有 ${failed.length - 1} 張也無法加入）` : ""));
    else if (added.length && !opts.quiet) notify(`已加入 ${added.length} 張照片。填好說明後按「保存相簿」，再按「發布」。`);
    return added.length;
  }
  const relFrom = (page, target) => "../".repeat((page.match(/\//g) || []).length) + target;
  // Uses an image already on the site (from the photo library).
  function useAsset(i, path, assetPath) {
    api.setAttr(i, path, "src", relFrom(current, assetPath));
  }
  // The site's images, with which pages use them (all pages are read, using
  // unsaved drafts where there are any).
  async function listAssets() {
    const source = project?.source;
    if (!source?.listFiles) return null;
    const files = (await source.listFiles("assets")).filter((f) => isImagePath(f.path));
    const textOf = {};
    for (const page of project.pages) {
      textOf[page] = draftsRef.current[page]?.present ?? (await source.readText(page).catch(() => ""));
    }
    for (const css of (await source.listFiles("css").catch(() => [])).filter((f) => f.path.endsWith(".css")))
      textOf[css.path] = await source.readText(css.path).catch(() => "");
    if (siteData) textOf[SITE_DATA] = siteData.text;
    if (albumsFile) textOf[ALBUMS_PATH] = albumsFile.text;
    const used = referencedImages(textOf, resolveFrom);
    const saved = new Set(files.map((f) => f.path));
    // Images picked but not saved yet are listed too, so they can be reused.
    const pending = Object.entries(staged)
      .filter(([p, st]) => !saved.has(p) && typeof st.file !== "string")
      .map(([p, st]) => ({ path: p, size: st.file.size, used: used.has(p), pending: true }));
    return [...pending, ...files.map((f) => ({ ...f, used: used.has(f.path) }))];
  }
  // Deletes images nothing references, as one saved version.
  async function deleteAssets(paths) {
    if (!project?.source.writable || !paths.length) return false;
    setBusy(true);
    try {
      await project.source.writeFiles(
        paths.map((p) => ({ path: p, delete: true })),
        "刪除未使用的圖片：" + paths.map((p) => p.split("/").pop()).join("、"),
      );
      for (const p of paths) invalidatePreviewCache(cache.current, p);
      notify(`已刪除 ${paths.length} 張沒有使用的圖片。`);
      if (project.source.kind === "cloud") refreshCloud();
      return true;
    } catch (e) {
      setError("刪除圖片失敗：" + e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  const readAsset = (p) => (staged[p] ? Promise.resolve(staged[p].file) : project.source.readBlob(p));
  // What the preview reads: the real source with staged images and an
  // unsaved theme laid over it.
  const themeText = theme && theme.text !== theme.original ? theme.text : null;
  const skinText = skin && skin.text !== skin.original ? skin.text : null;
  const siteText = siteData && siteData.text !== siteData.original ? siteData.text : null;
  const textCssPath = textCss?.path || null;
  const colorPreviewMap = useMemo(() => (colorSeed && textCss && hasPreview(textCss.text) && palette?.primary ? recolorMap(palette, colorSeed) : null), [colorSeed, textCss?.text, palette]);
  const albumsText = albumsDirty ? albumsFile.text : null;
  const textCssText = textCss && textCss.text !== textCss.original ? textCss.text : null;
  const navOverlayText = navFileDirty ? navFile.text : null;
  const navOverlay = useMemo(() => (navOverlayText !== null ? { path: navFile.spec.path, text: navOverlayText } : null), [navOverlayText]);
  const previewSource = useMemo(() => {
    if (!project) return null;
    invalidatePreviewCache(cache.current, THEME_PATH);
    invalidatePreviewCache(cache.current, SITE_CSS);
    const over = Object.fromEntries(Object.entries(staged).map(([k, v]) => [k, v.file]));
    if (themeText !== null) over[THEME_PATH] = themeText;
    if (skinText !== null) over[SITE_CSS] = skinText;
    invalidatePreviewCache(cache.current, SITE_DATA);
    if (siteText !== null) over[SITE_DATA] = siteText;
    invalidatePreviewCache(cache.current, ALBUMS_PATH);
    if (albumsText !== null) over[ALBUMS_PATH] = albumsText;
    if (navOverlay) {
      invalidatePreviewCache(cache.current, navOverlay.path);
      over[navOverlay.path] = navOverlay.text;
    }
    if (textCssPath) {
      invalidatePreviewCache(cache.current, textCssPath);
      if (textCssText !== null) over[textCssPath] = textCssText;
    }
    const base = stagedSource(project.source, over);
    // 配色 preview: colours written into scripts, SVGs and pages follow too.
    if (!colorPreviewMap) return base;
    cache.current = createPreviewCache();
    return {
      ...base,
      readText: async (path) => {
        const text = await base.readText(path);
        return TEXT_FILE.test(path) ? applyColorMap(text, colorPreviewMap).text : text;
      },
      readBlob: async (path) => (/\.svg$/i.test(path) ? new Blob([applyColorMap(await (await base.readBlob(path)).text(), colorPreviewMap).text]) : base.readBlob(path)),
    };
  }, [project, staged, themeText, skinText, siteText, textCssPath, textCssText, albumsText, colorPreviewMap, navOverlay]);

  /* -------------------------------------------------------------- theme */
  // Changes theme values in place ({ vars, fontUrl }); saved like any file.
  function setTheme(patch) {
    setThemeState((t) => (t ? { ...t, text: patchTheme(t.text, patch) } : t));
  }
  // AI themes (LabSite Cloud with an API key): one sentence → three themes,
  // already contrast-checked by the server. Applying one is setTheme().
  const aiAvailable = !!cloud.me?.ai && project?.source.kind === "cloud" && !(cloud.me.aiOff || []).includes(project.source.site.id);
  // 照片說明與替代文字: the photo at `src` (staged or saved), described by the AI.
  // `page`: the src is written relative to that page (an <img> on it).
  async function describePhoto(src, { page = null, note = "" } = {}) {
    if (!aiAvailable) throw new Error("這個網站沒有開啟 AI 助手。");
    if (page) src = resolveFrom(page, src) || src;
    if (/^(https?:|data:)/.test(src)) throw new Error("這張圖不在網站裡，AI 沒辦法讀取。");
    const raw = staged[src]?.file ?? (await project.source.readBlob(src));
    const photo = await toAiImage(raw);
    return cloudCalls.describePhoto(project.source.site.id, { ...photo, note: note || src.split("/").pop().replace(/\.[a-z0-9]+$/i, "").replace(/-[0-9a-f]{6}$/, "") });
  }
  // 活動快報: a sentence and maybe a photo → a news draft in both languages.
  async function quickNews({ text, date, photo }) {
    if (!aiAvailable) throw new Error("這個網站沒有開啟 AI 助手。");
    const image = photo ? await toAiImage(photo).catch(() => null) : null;
    return cloudCalls.quickNews(project.source.site.id, { text, date, ...(image || {}) });
  }
  // onText: the answer as it is written (邊寫邊顯示).
  const askAssistant = (body, onText) => {
    if (!aiAvailable) throw new Error("這個網站沒有開啟 AI 助手。");
    return cloudCalls.assistant(project.source.site.id, body, onText);
  };
  async function generateAiThemes(description) {
    if (!aiAvailable) throw new Error("這個網站沒有開啟 AI 外觀。");
    return cloudCalls.aiTheme(project.source.site.id, description);
  }
  const revertTheme = () => {
    setThemeState((t) => (t ? { ...t, text: t.original } : t));
    setTextCss((c) => (c ? { ...c, text: c.original } : c));
    setSkin((k) => (k ? { ...k, text: k.original, pending: null } : k));
  };
  // Previews another skin: its site.css and its theme (or the skin's theme
  // with this site's colours kept). Saved together with 保存外觀.
  async function previewSkin(id, { keepColors = false } = {}) {
    if (!project || !skin || !theme) return false;
    try {
      const files = await readSkin(project.source, id);
      setSkin((k) => ({ ...k, text: files.site, pending: id }));
      setThemeState((t) => ({ ...t, text: carryTextSize(t.text, themeForSkin(files.theme, t.original, { keepColors })) }));
      return true;
    } catch (e) {
      setError("無法載入版型：" + e.message);
      return false;
    }
  }

  /* ------------------------------------------------------------ saving */
  // Every save is one unit: the pages named, the images staged for them and
  // (optionally) js/data.js, written together — a single commit on GitHub.
  // Saves run one after another: an autosave still on its way never overlaps
  // the save (or publish) a person just asked for.
  function commitFiles(what, opts) {
    const run = saveQueue.current.then(() => writeChanges(what, opts));
    saveQueue.current = run.catch(() => {});
    return run;
  }
  // opts.auto: an autosave — quiet (no message, the buttons stay usable) and
  // marked so the server keeps one history entry per sitting.
  async function writeChanges({ pages = [], site = false, themeFile = false, albums: saveAlbumsFile = false, nav: saveNavFile = false, extra = [] }, { auto = false } = {}) {
    if (!project) return false;
    if (!project.source.writable) {
      setError("網址來源無法寫回，請用「下載此頁」取得修改後的檔案。");
      return false;
    }
    const files = [];
    const assets = [];
    for (const path of pages) {
      const html = drafts[path]?.present;
      if (html === undefined) continue;
      files.push({ path, text: html });
      for (const [target, st] of Object.entries(staged))
        if (st.page === path) {
          files.push(typeof st.file === "string" ? { path: target, text: st.file } : { path: target, blob: st.file });
          assets.push(target);
        }
    }
    if (site && siteData) {
      files.push({ path: SITE_DATA, text: siteData.text });
      // Album photos still listed in the file go with it; removed ones are dropped.
      const listed = new Set((readAlbum(siteData.text).photos || []).map((x) => x.src));
      for (const [target, st] of Object.entries(staged))
        if (st.page === SITE_DATA && listed.has(target)) {
          files.push({ path: target, blob: st.file });
          assets.push(target);
        }
    }
    const savedAlbums = saveAlbumsFile && albumsFile ? albumsFile.text : null;
    if (savedAlbums !== null) {
      files.push({ path: ALBUMS_PATH, text: savedAlbums });
      const listed = new Set(parseAlbums(savedAlbums).albums.flatMap((a) => a.photos.map((x) => x.src)));
      for (const [target, st] of Object.entries(staged))
        if (st.page === ALBUMS_PATH && listed.has(target)) {
          files.push(typeof st.file === "string" ? { path: target, text: st.file } : { path: target, blob: st.file });
          assets.push(target);
        }
    }
    const savedNav = saveNavFile && navFileDirty ? navFile.text : null;
    if (savedNav !== null) files.push({ path: navFile.spec.path, text: savedNav });
    for (const f of extra) if (!files.some((x) => x.path === f.path)) files.push(f);
    const savedTheme =themeFile && theme && theme.text !== theme.original ? theme.text : null;
    if (savedTheme !== null) files.push({ path: THEME_PATH, text: savedTheme });
    // A colour preview is never saved this way (配色 has its own 套用).
    const textToSave = textCss ? stripPreview(textCss.text) : null;
    const savedText = themeFile && textCss && textToSave !== textCss.original ? textToSave : null;
    if (savedText !== null) files.push({ path: textCss.path, text: savedText });
    const savedSkin = themeFile && skin && skin.text !== skin.original ? skin : null;
    if (savedSkin) {
      files.push({ path: SITE_CSS, text: savedSkin.text });
      if (savedSkin.pending) {
        try {
          files.push({ path: SKINS_PATH, text: withCurrent(await project.source.readText(SKINS_PATH), savedSkin.pending) });
        } catch {
          /* no manifest to update */
        }
      }
    }
    if (!files.length) return false;
    const names = files.map((f) => f.path);
    const message = (auto ? "自動保存：" : "") + saveMessage(files);
    const savedSite = site && siteData ? siteData.text : null;
    if (auto) setAutosave((a) => ({ ...a, status: "saving" }));
    else setBusy(true);
    try {
      const commit = await project.source.writeFiles(files, message, { auto });
      setOriginals((o) => {
        const next = { ...o };
        for (const path of pages) if (drafts[path]) next[path] = drafts[path].present;
        return next;
      });
      if (assets.length)
        setStaged((st) => {
          const next = { ...st };
          for (const t of assets) delete next[t];
          return next;
        });
      if (savedSite !== null) {
        invalidatePreviewCache(cache.current, SITE_DATA);
        // What was sent, not what is on screen now: typing may have gone on meanwhile.
        setSiteData((sd) => (sd ? { ...sd, original: savedSite } : sd));
      }
      if (savedTheme !== null) setThemeState((t) => (t ? { ...t, original: savedTheme } : t));
      if (savedText !== null) setTextCss((c) => (c ? { ...c, original: savedText } : c));
      if (savedAlbums !== null) {
        invalidatePreviewCache(cache.current, ALBUMS_PATH);
        setAlbumsFile((f) => (f ? { ...f, original: savedAlbums } : f));
      }
      for (const f of extra) invalidatePreviewCache(cache.current, f.path);
      if (savedNav !== null) {
        invalidatePreviewCache(cache.current, navFile.spec.path);
        setNavFile((f) => (f ? { ...f, original: savedNav } : f));
      }
      if (savedSkin)
        setSkin((k) => (k ? { ...k, original: savedSkin.text, current: savedSkin.pending || k.current, pending: null } : k));
      const what = names.length === 1 ? names[0] : names.length + " 個檔案";
      const kind = project.source.kind;
      setAutosave({ status: "saved", at: Date.now(), error: null });
      if (auto) {
        refreshCloud();
        return true;
      }
      notify(
        kind === "cloud"
          ? `已保存 ${what}（版本 ${String(commit || "").slice(0, 7)}）。按「發布」後網站才會更新。`
          : kind === "github"
            ? `已提交 ${what} 到 GitHub（commit ${String(commit || "").slice(0, 7)}），網站一兩分鐘後更新。`
            : project.source.offline
              ? `已將 ${what} 保存到本分頁的草稿。按「模擬發布」後可在「看網站」檢查結果。`
              : `已寫回 ${what}。請用 git 檢視變更後再提交。`,
      );
      if (kind === "cloud") refreshCloud();
      return true;
    } catch (e) {
      if (auto) setAutosave({ status: "error", at: Date.now(), error: e.message });
      else setError("寫入失敗：" + e.message);
      return false;
    } finally {
      if (!auto) setBusy(false);
    }
  }

  // Autosave (LabSite Cloud only): what was typed is stored as a draft a short
  // while after the last change, and when the tab goes to the background.
  // Looks (colours, type) are left out — trying one on should not save it.
  const autosaveOn = project?.source.kind === "cloud" && !!project.source.writable;
  const contentDirty = dirtyPages.length > 0 || siteDirty || albumsDirty || navFileDirty;
  const flushRef = useRef(null);
  flushRef.current = async () => {
    if (!autosaveOn || !contentDirty) return true;
    return commitFiles(
      { pages: dirtyPages, site: siteDirty, albums: albumsDirty, nav: navFileDirty, extra: albumsDirty ? await missingRuntime() : [] },
      { auto: true },
    );
  };
  useEffect(() => {
    if (!autosaveOn || !contentDirty || busy) return;
    const timer = setTimeout(() => flushRef.current(), AUTOSAVE_DELAY);
    return () => clearTimeout(timer);
    // Any edit restarts the wait, so nothing is sent in the middle of a sentence.
  }, [autosaveOn, contentDirty, busy, drafts, siteData?.text, albumsFile?.text, navFile?.text, staged]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushRef.current?.();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, []);
  const savePage = (path = current) => commitFiles({ pages: [path] });
  const saveAll = async () =>
    commitFiles({ pages: dirtyPages, site: siteDirty, themeFile: themeDirty, albums: albumsDirty, nav: navFileDirty, extra: albumsDirty ? await missingRuntime() : [] });
  const saveTheme = () => commitFiles({ themeFile: true });
  function setSiteField(key, value) {
    setSiteData((s) => {
      const text = patchSiteField(s.text, key, value);
      return { ...s, text, fields: readSiteFields(text).fields };
    });
  }
  const saveSiteData = () => commitFiles({ site: true });
  function revertPage(path = current) {
    if (!path || !originals[path]) return;
    setDrafts((d) => ({ ...d, [path]: createHistory(originals[path]) }));
    setStaged((st) => Object.fromEntries(Object.entries(st).filter(([, v]) => v.page !== path)));
  }

  return {
    project,
    pages: project?.pages ?? [],
    current,
    html: state?.present ?? null,
    pair,
    pairHtml: pair ? (drafts[pair]?.present ?? null) : null,
    pairStatus,
    sync,
    dismissSync,
    syncReport,
    others,
    comments: commentApi,
    draftOf: (path) => drafts[path]?.present ?? null,
    mirror,
    setMirror,
    ensurePair,
    ensureLoaded,
    applyAcademicUpdates,
    // A change to any page, loaded or not yet (the 新增論文 form edits two pages at once).
    editPage: (page, mutate) => edit(mutate, undefined, page),
    // Puts a loaded page back to an earlier HTML (還原這次修改); it can be undone like any edit.
    setPageHtml: (page, html) => dispatch({ type: "change", update: () => html, at: Date.now() }, page),
    checkPairs,
    original: current ? originals[current] : null,
    dirty: !!current && state?.present !== originals[current],
    dirtyPages,
    siteData,
    siteDirty,
    prepublishCheck,
    reviewRelease,
    news,
    setNewsItems,
    importSheetNews,
    detachNewsSheet,
    labelOf,
    nav: nav
      ? {
          ok: nav.ok,
          error: nav.error || null,
          style: nav.style,
          file: nav.path,
          groups: supportsGroups(nav),
          items: navItems(nav),
          pages: navPages(nav),
          dirty: navDirty,
        }
      : null,
    menu,
    saveNav,
    createPage,
    deletePage,
    pageLinks,
    library,
    theme: theme ? { ...readTheme(theme.text), dirty: themeDirty } : null,
    textSize: { ...textSize, dirty: themeDirty },
    colors: palette?.primary && !theme
      ? {
          palette,
          seed: colorSeed,
          previewing: !!textCss && hasPreview(textCss.text),
          canRestore: !!colorRecord && Object.keys(restoreMap(colorRecord, palette)).length > 0,
          preview: previewColors,
          clear: clearColorPreview,
          apply: applyColors,
          restore: restoreColors,
          map: colorSeed ? recolorMap(palette, colorSeed) : {},
        }
      : null,
    setTextSize,
    skins: skin ? { list: skin.list, current: skin.current, pending: skin.pending } : null,
    ai: { available: aiAvailable, generate: generateAiThemes, ask: askAssistant, describePhoto, quickNews },
    autoFix: { plan: autoFixPlan, typeset: fixTypeset, pdf: fixPdfLabels, shrink: shrinkPhoto, crop: cropPhoto, alt: altForPhoto },
    autosave: { ...autosave, on: autosaveOn, pending: autosaveOn && contentDirty },
    flushAutosave: () => flushRef.current(),
    waitForSaves: () => saveQueue.current,
    previewSkin,
    setTheme,
    revertTheme,
    saveTheme,
    readSnippet,
    insertFromLibrary,
    addToLibrary,
    anyDirty,
    busy,
    loadingPage,
    canNavigate: !working,
    error,
    setError,
    remembered,
    devInfo,
    selected,
    setSelected,
    focus,
    setFocus,
    cache: cache.current,
    scrolls: scrolls.current,
    previewSource,
    cloud,
    cloudCalls,
    cloudSite,
    refreshCloud,
    openCloud,
    publishCloud,
    restoreCloud,
    syncPlatformCloud,
    stagedCount: Object.keys(staged).length,
    openDirectory,
    reopenRemembered,
    forgetRemembered,
    openDev,
    openUrl,
    gh,
    loginGithub,
    logoutGithub,
    setGithubToken,
    openGithub,
    openPage,
    closeProject,
    ...api,
    replaceImage,
    notify,
    album,
    albums,
    albumsDirty,
    setAlbums,
    addPhotosToAlbum,
    saveAlbums,
    insertBlock,
    setEntrance,
    setButtonMotion,
    stageLibraryAsset,
    planAddresses,
    replaceAddresses,
    setAlbumPhotos,
    addAlbumPhotos,
    readStaged: (path) => staged[path]?.file || null,
    useAsset,
    listAssets,
    deleteAssets,
    readAsset,
    canListAssets: !!project?.source.listFiles,
    savePage,
    saveAll,
    revertPage,
    setSiteField,
    saveSiteData,
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
    boundary: () => dispatch({ type: "boundary" }),
    canUndo: !!state?.past.length,
    canRedo: !!state?.future.length,
  };
}
