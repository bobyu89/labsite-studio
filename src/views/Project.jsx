import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@radix-ui/themes";
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  FloppyDisk,
  DownloadSimple,
  WarningCircle,
  X,
  RocketLaunch,
  QrCode,
  ArrowSquareOut,
  Question,
  DotsThree,
  CaretLeft,
  House,
  Newspaper,
  Camera,
  Images,
  BookOpen,
  UsersThree,
  GraduationCap,
  PencilSimpleLine,
  AddressBook,
  Sparkle,
  ListChecks,
  ClockCounterClockwise,
  LinkSimple,
  Heartbeat,
  IdentificationCard,
  MagicWand,
  FileArrowUp,
  UserPlus,
  ShareNetwork,
  FileText,
  Tray,
  ChatsCircle,
  ArrowsClockwise,
} from "@phosphor-icons/react";
import { IconButton, Field, Modal, download } from "../components/ui";
import ProjectOpen from "../components/ProjectOpen";
import SectionList from "../components/SectionList";
import FieldInspector from "../components/FieldInspector";
import SitePreview from "../components/SitePreview";
import StudioNav, { showStudioPane } from "../components/StudioNav";
import SiteDataPanel from "../components/SiteDataPanel";
import PairPanel from "../components/PairPanel";
import CloudHistory from "../components/CloudHistory";
import LibraryPanel, { AddToLibrary } from "../components/LibraryPanel";
import SiteThemePanel from "../components/SiteThemePanel";
import CloudAlbums from "../components/CloudAlbums";
import { InsertAlbumDialog, AlbumBlockSettings } from "../components/AlbumBlock";
import { Thumb } from "../components/AlbumPanel";
import NewsPanel from "../components/NewsPanel";
import AddPublication, { publicationPages } from "../components/AddPublication";
import ImportPublications from "../components/ImportPublications";
import ExportPublications from "../components/ExportPublications";
import QrDialog from "../components/QrDialog";
import QuickPost from "../components/QuickPost";
import ScheduleDialog, { scheduleText } from "../components/ScheduleDialog";
import SemesterWizard from "../components/SemesterWizard";
import AcademicCenter from "../components/AcademicCenter";
import { useIntakeReview } from "../hooks/useIntakeReview";
import { expiredIntake, taipeiDate } from "../site/admissions.js";
import ContentTables from "../components/ContentTables";
import ShareDraft from "../components/ShareDraft";
import Comments, { sectionOf } from "../components/Comments";
import HealthCheck, { runHealth, saveHealth, HEALTH_EVERY } from "../components/HealthCheck";
import LabProfile from "../components/LabProfile";
import AutoFix from "../components/AutoFix";
import TeamDialog from "../components/TeamDialog";
import GettingStarted from "../components/GettingStarted";
import StartScreen, { startSkipped, countStartOpen } from "../components/StartScreen";
import ProfileImport from "../components/ProfileImport";
import SocialPost from "../components/SocialPost";
import AnnualReport from "../components/AnnualReport";
import NewPapers from "../components/NewPapers";
import PlatformSync from "../components/PlatformSync";
import { FormInbox, AskSettings } from "../components/VisitorTools";
import { FEATURES, planWith } from "../site/plans.js";
import { PasswordDialog } from "../components/PasswordLogin";
import Tour, { tourDone } from "../components/Tour";
import OrcidReminder from "../components/OrcidReminder";
import SyncNote from "../components/SyncNote";
import Presence from "../components/Presence";
import ReviewBanner from "../components/ReviewBanner";
import Assistant from "../components/Assistant";
import PromptBank from "../components/PromptBank";
import AssistantDock from "../components/AssistantDock";
import AlbumPanel from "../components/AlbumPanel";
import RelocatePanel from "../components/RelocatePanel";
import TextSizePanel from "../components/TextSizePanel";
import ColorPanel from "../components/ColorPanel";
import { applyColorMap } from "../site/palette.js";
import PublishSummary, { PublishChecks, AcademicSummary, PublishedAcademics } from "../components/PublishSummary";
import AnimationLibrary from "../components/AnimationLibrary";
import EmbedDialog from "../components/EmbedDialog";
import PagesPanel from "../components/PagesPanel";
import { ENTRANCES } from "../site/blockCatalog.js";
import EditorGuide, { guideDismissed } from "../components/EditorGuide";
import { parsePage, listSections, readHead, sectionMotion, sectionElements, pathOf } from "../site/page.js";
import { pageLabel } from "../hooks/useProject";
import { withEditButton } from "../site/cloud.js";

// 進場動畫 for one section, on sites without the template's own motion system.
// "項目依序出現" only where the section has items to stagger (動畫元件).
function EntrancePicker({ section, disabled, onChange }) {
  const value = section?.getAttribute("data-ls-anim") || "";
  const canStagger = !!section?.querySelector(".ls-stagger");
  return (
    <label className="page-picker motion-picker">
      <span>進場動畫</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        {ENTRANCES.filter(([id]) => id !== "stagger" || canStagger || value === "stagger").map(([id, label]) => (
          <option key={id || "none"} value={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

// Shown above the editor; brought into view when a new error appears, since
// the field that caused it may be far down the page.
function ErrorMessage({ text, onClose }) {
  const ref = useRef(null);
  useEffect(() => ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), [text]);
  return (
    <div className="message error" role="alert" ref={ref}>
      <WarningCircle size={20} />
      <span>{text}</span>
      <button onClick={onClose}>關閉</button>
    </div>
  );
}

const FIRST_KEY = "labsite.firstrun.v1";

export default function Project({ p, device, setDevice, setConfirm, trial }) {
  const [tab, showTab] = useState("blocks");
  // 標註多處: numbered pins the assistant asks the preview to show.
  const [pins, setPins] = useState([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [saving, setSaving] = useState(null);
  // Photo library: null (closed), { target: null } to manage, or
  // { target: { index, path } } to pick an image for one field.
  // 雲端相簿: null (closed), {} to manage, or { pick, title } to choose a photo.
  const [photos, setPhotos] = useState(null);
  const [insertAlbum, setInsertAlbum] = useState(false);
  const [animOpen, setAnimOpen] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);
  // Off while the user types in the preview: the inspector shows the field
  // but leaves the keyboard focus in the page.
  const [grabFocus, setGrabFocus] = useState(true);
  const [guide, setGuide] = useState(() => !trial && !guideDismissed());
  const [academicTab, setAcademicTab] = useState(p.project?.reviewIntake ? "review" : null);
  // An academic form is only a proposal until the review is accepted.
  // Ask before leaving it, and do not even switch the underlying page on cancel.
  const [academicPending, setAcademicPending] = useState(false);
  const leaveAcademic = (go = () => {}) => {
    const action = () => {
      setAcademicTab(null);
      setAcademicPending(false);
      return go();
    };
    if (!academicTab || !academicPending) return action();
    setConfirm({
      title: "放棄尚未套用的修改？",
      description: "招生或論文欄位還有修改。離開會清除這些輸入，已套用的草稿會保留。",
      confirmLabel: "放棄修改",
      confirmColor: "red",
      action,
    });
  };
  const setTab = (next) => leaveAcademic(() => {
    showTab(next);
    if (next !== "blocks") showStudioPane(studioRef, ".studio-right");
  });
  const cloudIntake = useIntakeReview(p.cloudCalls, p.cloudSite, !!academicTab);
  const intake = trial?.intake ?? cloudIntake;
  const [addPub, setAddPub] = useState(false);
  const [bulkPub, setBulkPub] = useState(null); // { n, works?, orcid? }
  const [orcidNonce, setOrcidNonce] = useState(0);
  const [exportPub, setExportPub] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [quickPost, setQuickPost] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [semester, setSemester] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [health, setHealth] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  // 每月體檢: the last report (from the site list); when it is more than 30
  // days old the editor runs one on its own, a few seconds after opening.
  const [healthReport, setHealthReport] = useState(null);
  const healthTried = useRef(null);
  const siteKey = p.cloudSite?.id || null;
  useEffect(() => {
    setHealthReport(p.cloudSite?.health || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey]);
  useEffect(() => {
    if (!siteKey || !p.pages?.length || healthTried.current === siteKey) return;
    const last = p.cloudSite?.health;
    if (last && Date.now() - last.at < HEALTH_EVERY) return;
    const t = setTimeout(async () => {
      healthTried.current = siteKey;
      try {
        const { findings, score } = await runHealth(p);
        const saved = await saveHealth(p, findings, score);
        if (saved?.report) setHealthReport(saved.report);
      } catch {
        /* quiet: the teacher can still run 網站體檢 by hand */
      }
    }, 5000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey, p.pages?.length]);
  // The side columns stick right under the bar, whatever height it wraps to.
  const studioRef = useRef(null);
  const barRef = useRef(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  useEffect(() => {
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const set = () => {
      bar.style.setProperty("--bar-height", bar.offsetHeight + "px");
      const top = parseFloat(getComputedStyle(bar).top) || 0;
      // offsetHeight is in the page's own (unzoomed) pixels, like `top`.
      studioRef.current?.style.setProperty("--studio-top", Math.round(top + bar.offsetHeight) + "px");
      // The floating assistant opens beside the right column, not over it.
      const right = studioRef.current?.querySelector(".studio-right");
      const beside = right && right.offsetLeft > (studioRef.current.offsetWidth || 0) / 2;
      studioRef.current?.style.setProperty("--inspector-w", (beside ? right.offsetWidth : 0) + "px");
    };
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    const right = studioRef.current?.querySelector(".studio-right");
    if (right) ro.observe(right);
    set();
    window.addEventListener("resize", set);
    return () => {
      window.removeEventListener("resize", set);
      ro.disconnect();
    };
  }, [p.project, p.current, tab, academicTab]);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [aiSeed, setAiSeed] = useState(null);
  const [aiOpen, setAiOpen] = useState(false);
  // 新手步驟 the first time on LabSite Cloud, then 今天想改什麼 each time a
  // site is opened (unless turned off).
  const [tour, setTour] = useState(false);
  const [start, setStart] = useState(false);
  // 第一次使用: someone new to LabSite (no tour seen, steps not finished)
  // gets three steps on the start screen instead of the tour.
  const [firstOn, setFirstOn] = useState(() => {
    try {
      return localStorage.getItem(FIRST_KEY) !== "done" && !tourDone();
    } catch {
      return false;
    }
  });
  const [firstLook, setFirstLook] = useState(false);
  const [firstPublished, setFirstPublished] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importData, setImportData] = useState(null);
  const [importDone, setImportDone] = useState({});
  const [socialOpen, setSocialOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [papersOpen, setPapersOpen] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  // Right after the 建立網站精靈: 從我的資料帶入 opens first, to fill the new site.
  const [importWelcome, setImportWelcome] = useState(false);
  const openedSite = p.project?.source.kind === "cloud" && p.project.source.writable ? p.project.source.site.id : null;
  useEffect(() => {
    if (!openedSite) return;
    // On LabSite Cloud the tour and the start screen take the place of the
    // three-step card (still under 使用說明).
    setGuide(false);
    if (p.project?.reviewIntake) return;
    let fromWizard = false;
    try {
      fromWizard = sessionStorage.getItem("labsite.afterWizard") === openedSite;
      if (fromWizard) sessionStorage.removeItem("labsite.afterWizard");
    } catch {
      /* open as usual */
    }
    const t = setTimeout(() => {
      countStartOpen();
      if (fromWizard && p.ai?.available) {
        setImportWelcome(true);
        setImportOpen(true);
      } else if (firstOn) setStart(true);
      else if (!tourDone()) setTour(true);
      else if (!startSkipped()) setStart(true);
    }, 1200);
    return () => clearTimeout(t);
  }, [openedSite]);
  // A request for another page waits until that page is open.
  const [introPage, setIntroPage] = useState(null);
  useEffect(() => {
    if (!introPage || p.loadingPage) return;
    setIntroPage(null);
    if (introPage !== p.current || tab !== "blocks") return;
    const boxes = [...studioRef.current.querySelectorAll(".studio-right .field-inspector textarea")].slice(0, 4);
    const zh = (t) => /[\u4e00-\u9fff]/.test(t.value);
    const box = boxes.sort((a, b) => zh(b) - zh(a) || b.value.length - a.value.length)[0];
    if (box) {
      box.focus({ preventScroll: true });
      box.select();
      box.scrollIntoView({ block: "center" });
      p.notify("反白的是首頁介紹。輸入研究室的介紹後，按「發布」更新網站。");
    }
  }, [introPage, p.loadingPage, p.current, tab]);

  const [pendingAsk, setPendingAsk] = useState(null);
  useEffect(() => {
    if (pendingAsk && p.current === pendingAsk.page && p.html) {
      setAiSeed({ text: pendingAsk.text, n: Date.now(), send: true });
      setAiOpen(true);
      setPendingAsk(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAsk, p.current, p.html]);
  // After publishing: { previous } — the version visitors saw before, so it can be put back.
  const [published, setPublished] = useState(null);
  // A photo dropped anywhere else would make the browser open the file and
  // leave the editor; catch it and say where photos go instead.
  useEffect(() => {
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
    const over = (e) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      p.notify("照片請拖到照片欄位或預覽中的圖片上" + (p.album?.ok ? "，或「活動相簿」分頁。" : "。"));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [p.album?.ok]);
  const parsed = useMemo(() => (p.html ? parsePage(p.html) : null), [p.html]);
  const sections = useMemo(() => (parsed ? listSections(parsed.doc) : []), [parsed]);
  const head = useMemo(() => (parsed ? readHead(parsed.doc) : null), [parsed]);
  const today = intake?.today || taipeiDate();
  const expired = useMemo(() => expiredIntake(parsed?.doc, today), [parsed, today]);
  const intakeNotice = intake?.notice || (expired && { kind: "expired", text: "草稿招生截止日已過（" + expired + "）" }) ||
    (intake?.error && { kind: "error", text: "暫時無法核對公開版招生資訊" });
  const intakeAction = intakeNotice?.kind === "error" ? "重試" : intakeNotice?.kind === "soon" ? "查看招生日期" : "核對招生狀態";
  const showIntake = () => {
    if (intakeNotice?.kind === "error") return intake.reload();
    setAcademicTab(intake?.notice && (!expired || intake.notice.kind !== "expired") ? "review" : "admissions");
  };
  const selected = Math.min(p.selected, Math.max(0, sections.length - 1));
  const writable = !!p.project?.source.writable;
  const isCloud = p.project?.source.kind === "cloud";
  const unsavedCount =
    p.dirtyPages.length + (p.siteDirty ? 1 : 0) + (p.textSize?.dirty ? 1 : 0) + (p.albumsDirty ? 1 : 0) + (p.nav?.dirty && p.nav.file !== "js/data.js" ? 1 : 0);
  // The album block in the selected section, if any.
  const albumEl = parsed ? sectionElements(parsed.doc)[selected]?.querySelector(".ls-album[data-album]") : null;
  const albumBlockInfo = albumEl
    ? { album: albumEl.getAttribute("data-album"), layout: albumEl.getAttribute("data-layout") || "grid", path: pathOf(albumEl, sectionElements(parsed.doc)[selected]) }
    : null;
  const insertAfter = sections.length ? selected : -1;
  const pickPhoto = (title, pick) => setPhotos({ title, pick });
  // Site path of an image URL (share images are absolute URLs).
  const assetOf = (url) => {
    const at = String(url).indexOf("assets/");
    return at >= 0 ? decodeURI(String(url).slice(at).split(/[?#]/)[0]) : String(url);
  };
  const shareUrl = (assetPath) => (p.cloudSite?.url ? p.cloudSite.url.replace(/\/?$/, "/") + assetPath : assetPath);
  // 學生、助理 (contributor): instead of 發布, the saved changes go to the
  // site's teachers with a note (the same checks and changes are shown).
  const contributor = isCloud && p.cloudSite?.role === "contributor";
  const openCheck = (page, kind) => {
    setConfirm(null);
    if (kind === "admissions" || kind === "papers") setAcademicTab(kind);
    else if (page) enter("blocks", page);
    else setTab("site");
  };
  const onRequestReview = async () => {
    if (p.anyDirty && !(await p.saveAll())) return;
    await p.waitForSaves();
    const pending = await p.cloudCalls.pending(p.cloudSite.id).catch(() => null);
    if (!pending?.expected?.draft) {
      p.setError("無法確認待審版本，請重新整理後再試。");
      return;
    }
    const review = await p.reviewRelease(pending).catch(() => null);
    const note = { current: null };
    setConfirm({
      title: "請老師看看並發布？",
      description: `網站的老師會在「我的網站」和編輯畫面看到你的請求。${pending.expected.published ? "老師發布前，訪客仍看到原本的網站。" : "老師第一次發布後，訪客才能看到網站。"}`,
      body: (
        <>
          <label className="field review-note">
            <span>給老師的話（選填）</span>
            <textarea ref={(el) => (note.current = el)} rows={3} placeholder="例如：更新了 11 月的活動照片和兩則消息" />
          </label>
          <AcademicSummary changes={review?.academics} remindForm={planHas("forms")} />
          <PublishChecks checks={review?.checks ?? null} onOpen={openCheck} />
          <PublishSummary p={p} pending={pending} me={p.cloud.me?.email} />
        </>
      ),
      confirmLabel: "送給老師",
      confirmColor: "orange",
      cancelLabel: "先不要",
      action: async () => {
        const text = note.current?.value || "";
        try {
          await p.cloudCalls.requestReview(p.cloudSite.id, text, pending.expected);
          await p.refreshCloud();
          p.notify("已送給老師。老師發布後，網站就會更新。");
        } catch (e) {
          p.setError(e.message);
        }
      },
    });
  };
  const onPublish = async () => {
    // Save first, then ask the teacher to approve the exact versions in the summary.
    if (p.anyDirty && !(await p.saveAll())) return;
    await p.waitForSaves();
    const pending = await p.cloudCalls.pending(p.cloudSite.id).catch(() => null);
    if (!pending?.expected?.draft) {
      p.setError("無法確認待發布版本，請重新整理後再試。公開網站保持不變。");
      return;
    }
    const review = await p.reviewRelease(pending).catch(() => null);
    if (!review) {
      p.setError("無法完成這一版的發布前檢查，請重新整理後再試。公開網站保持不變。");
      return;
    }
    const { checks, academics, changed } = review;
    const warn = checks.some((c) => c.level === "warn");
    const body = (
      <>
        <AcademicSummary changes={academics} remindForm={planHas("forms")} />
        <PublishChecks
          checks={checks}
          onOpen={openCheck}
          typoPages={aiOn ? [...new Set(changed.filter((x) => p.pages.includes(x)))].slice(0, 6) : null}
          onTypos={(page) => {
            setConfirm(null);
            leaveAcademic(() => {
              showTab("blocks");
              if (page !== p.current) switchPage(page);
              setPendingAsk({ page, text: "檢查這一頁有沒有錯字或不通順的地方。" });
            });
          }}
        />
        <PublishSummary p={p} pending={pending} me={p.cloud.me?.email} />
        <p className="small-note schedule-link">
          想在活動當天或指定時間才上線？
          <button
            type="button"
            className="text-link"
            onClick={() => {
              setConfirm(null);
              setScheduling(pending.expected);
            }}
          >
            預約時間發布
          </button>
        </p>
      </>
    );
    const previous = pending.expected.published;
    const done = (result) => {
      if (!result) return;
      setPublished({ undoId: result.undoId, academics, first: !previous, expected: { draft: pending.expected.draft, published: pending.expected.draft } });
      if (firstOn) {
        setFirstPublished(true);
        setFirstOn(false);
        try {
          localStorage.setItem(FIRST_KEY, "done");
        } catch {
          /* private window */
        }
      }
    };
    setConfirm({
      title: "發布到網站？",
      description: `你正在確認已保存的版本 ${pending.expected.draft.slice(0, 7)}。發布後，所有訪客都能看到以下變更。`,
      body,
      confirmLabel: warn ? "仍要發布" : "發布",
      confirmColor: "orange",
      cancelLabel: "先不要",
      action: async () => done(await p.publishCloud(pending.expected.draft, { message: false, expected: pending.expected })),
    });
  };

  if (!p.project)
    return (
      <>
        <div className="page-heading compact">
          <div>
            <h1>真實網站</h1>
            <p>直接開啟研究室網站的原始檔，拖拉區塊、改文字與圖片，寫回原檔。</p>
          </div>
        </div>
        {p.error && (
          <div className="message error" role="alert">
            <WarningCircle size={20} />
            <span>{p.error}</span>
            <button onClick={() => p.setError(null)}>關閉</button>
          </div>
        )}
        <ProjectOpen p={p} />
        <p className="small-note">
          支援的網站結構：根目錄與 <code>en/</code> 下的 .html 頁面、<code>css/main.css</code>、<code>js/data.js</code>。修改只動你選的文字、圖片與區塊順序，其餘原始碼一字不改。
        </p>
      </>
    );

  if (!p.current)
    return (
      <div className="page-heading compact">
        <div>
          <h1>{p.project.source.name}</h1>
          <p>{p.error ? p.error : "正在讀取頁面…"}</p>
        </div>
        {p.error && (
          <Button variant="surface" onClick={p.closeProject}>
            關閉專案
          </Button>
        )}
      </div>
    );
  const zh = p.pages.filter((x) => !x.startsWith("en/"));
  const en = p.pages.filter((x) => x.startsWith("en/"));
  const switchPage = (path, section) => {
    p.boundary();
    showStudioPane(studioRef, ".editor-canvas");
    return p.openPage(path, { section });
  };
  const enter = (toTab, page, section) => leaveAcademic(() => {
    showTab(toTab);
    if (page && (page !== p.current || p.loadingPage || section != null)) return switchPage(page, section);
    showStudioPane(studioRef, toTab === "blocks" ? ".editor-canvas" : ".studio-right");
    return true;
  });
  const hasNews = !!p.news && p.news.reason !== "missing";
  const membersPage = p.pages.find((x) => !x.startsWith("en/") && /(^|\/)(members?|team|people)\.html?$/i.test(x));
  const openPhotos = () => (p.album?.ok ? setTab("album") : setPhotos({}));
  // 快速新增: the things a lab adds again and again, one click from anywhere.
  const quick = [
    publicationPages(p.pages).length > 0 && { id: "pub", title: "論文", run: () => setAddPub(true) },
    hasNews && { id: "news", title: "最新消息", run: () => setTab("news") },
    membersPage && {
      id: "members",
      title: "成員",
      run: () => {
        enter("blocks", membersPage);
        p.notify("在預覽點要改的成員；要新增成員，在右邊的成員清單按「新增」。");
      },
    },
    (p.album?.ok || p.canListAssets) && { id: "photos", title: "活動照片", run: openPhotos },
    membersPage && writable && { id: "semester", title: "學期更新", run: () => setSemester(true) },
    hasNews && isCloud && writable && p.ai?.available && p.news?.ok && !p.news.sheetId && { id: "quickpost", title: "活動快報", run: () => setQuickPost(true) },
  ].filter(Boolean);
  const dot = (label) => <span className="unsaved-dot" aria-label={label} />;
  const more = [
    hasNews && { id: "news", title: "最新消息", mark: p.siteDirty && dot("未保存") },
    { id: "pages", title: "頁面與選單", mark: p.nav?.dirty && dot("未保存") },
    { id: "site", title: "研究室資料", mark: p.siteDirty && dot("未保存") },
    (p.theme || p.textSize?.available) && { id: "theme", title: "外觀與字體大小", mark: p.textSize?.dirty && dot("未保存") },
    { id: "pair", title: "中英對照", mark: p.pairStatus[p.current] === "diff" && dot("結構不同") },
    { id: "head", title: "分享設定" },
  ].filter(Boolean);
  const PANEL_TITLES = { data: "論文與成員總表", news: "最新消息", pages: "頁面與選單", site: "研究室資料", theme: "外觀與字體大小", pair: "中英對照", head: "分享設定", album: "活動相簿", history: "舊版本" };
  const inEnglish = p.current?.startsWith("en/");
  const pageList = inEnglish ? en : zh;
  const pending = trial?.site.unpublished ?? (isCloud && p.cloudSite?.unpublished);
  const state = unsavedCount > 0 || academicPending ? "dirty" : pending ? "pending" : "live";
  const auto = p.autosave;
  // On LabSite Cloud edits save themselves; only looks (colours, type) wait for 保存.
  const stateText =
    auto.on && auto.status === "saving"
      ? "正在自動保存…"
      : auto.on && auto.pending
        ? auto.status === "error"
          ? "自動保存沒有成功，請按「保存」"
          : "修改會自動保存"
        : academicPending
          ? (unsavedCount ? "尚未保存，學術資料待套用" : "學術資料尚未套用")
        : state === "dirty"
          ? auto.on
            ? "外觀的修改尚未保存"
            : `${unsavedCount} 處修改尚未保存`
          : state === "pending"
            ? auto.on
              ? "已自動保存，尚未發布"
              : "已保存，尚未發布"
            : trial ? "草稿與訪客版相同" : isCloud
              ? "草稿已發布"
              : !writable
                ? "這個來源不能寫回"
                : "";
  const aiOn = isCloud && writable && !!p.ai?.available;
  // 中英不同步 for this page: tags in the section list, a note above the fields.
  const syncMarks = {};
  for (const x of p.sync || [])
    if (x.section !== null) syncMarks[x.section] = x.reason === "untranslated" ? "還有中文沒翻" : x.behind === "en" ? "英文未更新" : "中文未更新";
  const syncHere = (p.sync || []).filter((x) => x.section === selected || x.section === null);
  // Open notes per section of this page, and where the first open note is.
  const openComments = (p.comments?.list || []).filter((c) => !c.resolvedAt);
  const commentCounts = {};
  for (const c of openComments.filter((c) => c.page === p.current)) {
    const at = sectionOf(c, sections);
    if (at !== null) commentCounts[at] = (commentCounts[at] || 0) + 1;
  }
  const askAi = (text) => {
    setAiSeed({ text, n: Date.now(), send: true });
    setAiOpen(true);
  };
  // 今天想改什麼: each tile closes the start screen and goes to the place.
  const go = (fn) => () => {
    setStart(false);
    fn();
  };
  const homePage = p.pages.includes("index.html") ? "index.html" : p.pages[0];
  // 進階功能 (方案): open it, or say which plan has it.
  const planHas = (f) => !p.cloudSite?.plan || p.cloudSite.plan.features.includes(f);
  const gated = (f, fn) => go(() => (planHas(f) ? fn() : p.setError(`「${FEATURES[f]}」是 ${planWith(f)} 方案的功能，這個網站目前是${p.cloudSite.plan.name}。`)));
  const planTag = (f) => (planHas(f) ? "" : `（${planWith(f)}）`);
  const startTiles = [
    isCloud && p.cloudSite?.inbox > 0 && { id: "inbox-new", icon: <Tray size={30} />, title: `有 ${p.cloudSite.inbox} 筆新的報名／詢問`, text: "來自網站上的報名表", run: go(() => setFormOpen(true)) },
    // 研究平台同步 (platform.js): only for a site an administrator linked to a platform teacher.
    isCloud && p.cloudSite?.platform && { id: "platform", icon: <ArrowsClockwise size={30} />, title: "從研究平台同步", text: "論文、學生、個人資料，研究平台改一次網站跟著改", run: go(() => setPlatformOpen(true)) },
    isCloud && p.cloudSite?.papers > 0 && { id: "papers-new", icon: <BookOpen size={30} />, title: `ORCID 有 ${p.cloudSite.papers} 篇新論文`, text: "AI 寫好了消息草稿，看過再加入", run: go(() => setPapersOpen(true)), tone: "ai" },
    aiOn && { id: "import", icon: <FileArrowUp size={30} />, title: "從我的資料帶入", text: "履歷或舊網站，AI 整理好放進網站", run: go(() => setImportOpen(true)), tone: "ai" },
    { id: "academic", icon: <GraduationCap size={30} />, title: "學術資料中心", text: "同步招生資訊，編輯中英文論文", run: go(() => setAcademicTab("admissions")) },
    isCloud && { id: "health", icon: <Heartbeat size={30} />, title: "網站體檢", text: "看一遍全站，列出最該先處理的事", run: go(() => setHealth(true)), tone: "ai" },
    p.project?.source.writable && { id: "autofix", icon: <MagicWand size={30} />, title: "一鍵修正", text: "間距、標點、太大的照片，平台直接改", run: go(() => setFixOpen(true)) },
    hasNews && p.news?.ok && !p.news.sheetId && { id: "news", icon: <Newspaper size={30} />, title: "加一則最新消息", text: "公告、獲獎、活動，日期自動排序", run: go(() => setTab("news")) },
    hasNews && aiOn && p.news?.ok && !p.news.sheetId && { id: "quick", icon: <Camera size={30} />, title: "活動快報", text: "照片＋一句話，AI 寫好中英文消息", run: go(() => setQuickPost(true)), tone: "ai" },
    (p.album?.ok || p.canListAssets) && { id: "photos", icon: <Images size={30} />, title: "放活動照片", text: "一次加很多張，自動縮小", run: go(openPhotos) },
    publicationPages(p.pages).length > 0 && { id: "pub", icon: <BookOpen size={30} />, title: "加論文", text: isCloud ? "貼 DOI 自動帶出，或一次匯入" : "輸入作者、年份與論文資料", run: go(() => setAddPub(true)) },
    membersPage && { id: "members", icon: <UsersThree size={30} />, title: "改成員", text: "點成員頁上要改的人", run: go(() => enter("blocks", membersPage)) },
    membersPage && { id: "semester", icon: <GraduationCap size={30} />, title: "學期更新", text: "畢業、年級加一、新成員一次做完", run: go(() => setSemester(true)) },
    homePage && { id: "home", icon: <PencilSimpleLine size={30} />, title: "改首頁的文字", text: "研究室介紹、主視覺標題", run: go(() => enter("blocks", homePage)) },
    { id: "site", icon: <AddressBook size={30} />, title: "改電話、地址、Email", text: "研究室資料，全站一起更新", run: go(() => setTab("site")) },
    isCloud && aiOn && hasNews && p.news?.ok && { id: "social", icon: <ShareNetwork size={30} />, title: "社群貼文" + planTag("social"), text: "一則消息變成 Facebook、LinkedIn 貼文和配圖", run: gated("social", () => setSocialOpen(true)), tone: "ai" },
    isCloud && publicationPages(p.pages).length > 0 && { id: "papers", icon: <BookOpen size={30} />, title: "新論文自動上架" + planTag("papers"), text: "每週看一次 ORCID，新論文附上消息草稿", run: gated("papers", () => setPapersOpen(true)), tone: "ai" },
    isCloud && !contributor && { id: "form", icon: <Tray size={30} />, title: "招生報名表" + planTag("forms"), text: "網站上放一張表單，報名資料收在這裡", run: gated("forms", () => setFormOpen(true)) },
    isCloud && !contributor && aiOn && { id: "ask", icon: <ChatsCircle size={30} />, title: "訪客問答小幫手" + planTag("ask"), text: "訪客提問，AI 依網站內容回答", run: gated("ask", () => setAskOpen(true)), tone: "ai" },
    isCloud && { id: "report", icon: <FileText size={30} />, title: "年度成果報告" + planTag("report"), text: "一年的論文、消息、團隊整理成 Word", run: gated("report", () => setReportOpen(true)) },
    isCloud && !contributor && { id: "team", icon: <UserPlus size={30} />, title: "邀請學生、助理", text: "加入後由你核准發布", run: go(() => setTeamOpen(true)) },
    isCloud && { id: "lab", icon: <IdentificationCard size={30} />, title: "研究室檔案", text: "一句話介紹、語氣、用詞，AI 照這份寫", run: go(() => setLabOpen(true)), tone: "ai" },
    aiOn && { id: "ai", icon: <Sparkle size={30} />, title: "請 AI 助手幫我改", text: "用一句話說想改什麼", run: go(() => setAiOpen(true)), tone: "ai" },
    (publicationPages(p.pages).length > 0 || membersPage) && { id: "data", icon: <ListChecks size={30} />, title: "檢查論文和成員", text: "重複、英文頁缺漏、沒有 DOI", run: go(() => setTab("data")) },
    isCloud && { id: "history", icon: <ClockCounterClockwise size={30} />, title: "找回舊版本", text: "看改了什麼，或還原成之前的樣子", run: go(() => setTab("history")) },
  ].filter(Boolean);
  const startStatus = p.cloudSite && !p.cloudSite.published ? "這是草稿，首次發布後訪客才能看到網站。" : p.cloudSite?.unpublished ? "有修改還沒發布，訪客看到的還是舊的網站。" : "已保存的修改都已發布。";
  const me = p.cloud?.me;
  const firstSteps =
    firstOn && isCloud
      ? {
          steps: [
            {
              id: "password",
              title: "設定密碼",
              text: "設好之後，換電腦或用手機，輸入 Email 和密碼就能進來，不用再找人要連結。",
              doneText: "已經設定好，下次用 Email 和密碼登入。",
              done: !me || me.via !== "session" || me.hasPassword,
              actions: [{ label: "設定密碼", primary: true, run: go(() => setPasswordOpen(true)) }],
            },
            {
              id: "look",
              title: "把你的資料放進網站",
              text: aiOn ? "手上有履歷或舊網站嗎？AI 會整理好，你勾選要放的，就不用一格一格打字。" : "先看看網站現在的樣子：標著「範例」的地方，都要換成你們的資料。",
              doneText: "很好，接下來改一個地方，再發布看看。",
              done: firstLook,
              actions: [
                aiOn && {
                  label: "從我的履歷或舊網站帶入",
                  primary: true,
                  run: go(() => {
                    setFirstLook(true);
                    setImportOpen(true);
                  }),
                },
                {
                  label: aiOn ? "我先自己看看" : "看看網站",
                  primary: !aiOn,
                  run: go(() => {
                    setFirstLook(true);
                    if (homePage) enter("blocks", homePage);
                  }),
                },
              ].filter(Boolean),
            },
            {
              id: "publish",
              title: "完成第一個修改，按「發布」",
              text: "改首頁的一句話，按右上角的「發布」，訪客看到的網站就更新了。改錯了也能找回來。",
              done: firstPublished || !!p.cloudSite?.published,
              actions: [
                {
                  label: "改首頁的一句話",
                  primary: true,
                  run: go(() => {
                    if (homePage) leaveAcademic(() => {
                      showTab("blocks");
                      p.boundary();
                      setIntroPage(homePage);
                      p.openPage(homePage, { section: 0 });
                    });
                  }),
                },
              ],
            },
          ],
        }
      : null;
  const monthly = healthReport && Date.now() - healthReport.at < HEALTH_EVERY ? healthReport : null;
  const startNotices = [
    intakeNotice && { id: "intake", text: intakeNotice.text + "，" + intakeAction + " →", run: go(showIntake) },
    monthly &&
      monthly.top.length > 0 && {
        id: "monthly",
        text: `本月體檢 ${monthly.score} 分：先處理「${monthly.top[0].title}」${monthly.count > 1 ? `等 ${monthly.count} 件` : ""} →`,
        run: go(() => setHealth(true)),
      },
    p.cloudSite?.review?.status === "waiting" && !contributor && { id: "review", text: `${p.cloudSite.review.by.split("@")[0]} 請你看看並發布 →`, run: go(onPublish) },
    p.cloudSite?.platform?.pending > 0 && !contributor && { id: "platform", text: `研究平台有 ${p.cloudSite.platform.pending} 項更新待發布，看看改了什麼，然後發布 →`, run: go(onPublish) },
    p.cloudSite?.unpublished && !contributor && !(p.cloudSite?.platform?.pending > 0) && { id: "publish", text: "看看改了什麼，然後發布 →", run: go(onPublish) },
    openComments.length > 0 && {
      id: "comments",
      text: `有 ${openComments.length} 則留言還沒處理 →`,
      run: go(() => {
        const c = openComments[openComments.length - 1];
        enter("blocks", c.page, c.section);
      }),
    },
    (p.sync || []).length > 0 && { id: "sync", text: `這一頁有 ${p.sync.length} 段中英文沒有一起更新 →`, run: go(() => setTab("blocks")) },
  ].filter(Boolean);
  const close = async () => {
    // Store what was just typed before leaving; only unsaved looks still need a decision.
    const stored = auto.on && auto.pending ? await p.flushAutosave() : true;
    const left = auto.on ? (stored ? (p.textSize?.dirty ? 1 : 0) : unsavedCount) : unsavedCount;
    if (left > 0 || academicPending) setConfirm({
      title: "離開這個網站？",
      description: [
        left > 0 && `有 ${left} 處修改尚未保存。`,
        academicPending && "學術資料尚未套用到草稿。",
        "離開會清除這些輸入。",
      ].filter(Boolean).join(""),
      confirmLabel: "放棄修改並離開",
      confirmColor: "red",
      action: p.closeProject,
    });
    else p.closeProject();
  };
  return (
    <div className="studio" ref={studioRef}>
      <div className="studio-bar" ref={barRef} data-tools-open={toolsOpen || undefined}>
        <button type="button" className="studio-site" onClick={trial?.options ?? close} title={trial ? "試用選項" : "回到網站列表"}>
          {!trial && <CaretLeft size={16} />}
          <strong>{p.project.source.name}</strong>
        </button>
        <IconButton label="復原" onClick={p.undo} disabled={!p.canUndo}>
          <ArrowCounterClockwise size={19} />
        </IconButton>
        <IconButton label="重做" onClick={p.redo} disabled={!p.canRedo}>
          <ArrowClockwise size={19} />
        </IconButton>
        <div className="studio-context">
          <span className="studio-page">
            <strong>{p.labelOf(p.current)}</strong>
            <span>{p.current}</span>
          </span>
          <span className={"studio-state " + (auto.on && auto.pending && auto.status === "error" ? "dirty" : auto.on && auto.pending ? "pending" : state)} role="status">
            {p.loadingPage ? `正在讀取${p.labelOf(p.loadingPage)}…` : stateText}
          </span>
        </div>
        <Presence others={p.others} current={p.current} labelOf={p.labelOf} onOpen={(page) => page && page !== p.current && enter("blocks", page)} />
        {isCloud && p.cloudSite?.schedule && (
          <span className={"schedule-chip" + (p.cloudSite.schedule.error ? " failed" : "")} role="status">
            {p.cloudSite.schedule.error ? `預約發布沒有成功：${p.cloudSite.schedule.error}` : `已預約 ${scheduleText(p.cloudSite.schedule.at)} 發布`}
            {!contributor && (
              <button
                type="button"
                className="text-link"
                onClick={async () => {
                  try {
                    await p.cloudCalls.cancelSchedule(p.cloudSite.id, p.cloudSite.schedule.id ?? p.cloudSite.schedule.setAt);
                    await p.refreshCloud();
                    p.notify("已取消預約發布。");
                  } catch (e) {
                    p.setError(e.message);
                  }
                }}
              >
                取消預約
              </button>
            )}
          </span>
        )}
        {writable && (unsavedCount > 0 || !isCloud) && (
          <Button
            variant={isCloud || trial ? "surface" : "solid"}
            color={isCloud || trial ? "gray" : undefined}
            onClick={p.saveAll}
            disabled={unsavedCount === 0 || p.busy}
            title={academicPending ? "只保存已套用的草稿。請先核對並套用學術資料。" : auto.on ? "現在就存成草稿（平常會自動保存）" : undefined}
          >
            <FloppyDisk size={18} />
            {p.busy ? "處理中" : auto.on ? "保存" : unsavedCount > 1 ? `保存（${unsavedCount}）` : "保存"}
          </Button>
        )}
        {trial?.actions}
        {isCloud && p.cloudSite?.url && (
          <Button variant="surface" color="gray" className="studio-visit" onClick={() => window.open(withEditButton(p.cloudSite.url), "_blank", "noopener")} title={"在新分頁打開 " + p.cloudSite.url}>
            <ArrowSquareOut size={18} />
            看網站
          </Button>
        )}
        {isCloud && (
          <Button variant="surface" color="gray" className="share-open" onClick={() => setSharing(true)} title="給沒有帳號的人看還沒發布的網站">
            <LinkSimple size={18} />
            分享草稿
          </Button>
        )}
        {isCloud && p.cloudSite?.url && (
          <IconButton className="icon-button studio-extra" label="QR Code（海報、名片用）" onClick={() => setQrOpen(true)}>
            <QrCode size={19} />
          </IconButton>
        )}
        {isCloud && (
          <Button
            color="orange"
            className="publish-button"
            onClick={contributor ? onRequestReview : onPublish}
            disabled={p.busy || (!p.cloudSite?.unpublished && !p.anyDirty)}
            title={!p.cloudSite?.unpublished && !p.anyDirty ? "沒有需要發布的修改" : contributor ? "請網站的老師看過後發布" : "把網站更新成最新版本"}
          >
            <RocketLaunch size={18} />
            {contributor ? "請老師發布" : "發布"}
          </Button>
        )}
        <button type="button" className="icon-button studio-tools" aria-expanded={toolsOpen} aria-label="更多工具"
          onClick={() => setToolsOpen(open => !open)}>
          {toolsOpen ? <X size={19} /> : <DotsThree size={22} weight="bold" />}
        </button>
        {(isCloud || trial) && writable && (
          <Button variant="surface" color="gray" className="start-open" onClick={() => setStart(true)} title="常用的修改，一鍵到">
            <House size={18} />
            今天想改什麼
          </Button>
        )}
        <IconButton className="icon-button studio-extra" label="使用說明" onClick={() => setGuide((g) => !g)}>
          <Question size={19} />
        </IconButton>
        <IconButton className="icon-button studio-extra" label="下載此頁 HTML" onClick={() => download(p.html, p.current.split("/").pop(), "text/html")}>
          <DownloadSimple size={18} />
        </IconButton>
        <StudioNav studio={studioRef} />
      </div>
      {p.error && (
        <ErrorMessage text={p.error} onClose={() => p.setError(null)} />
      )}
      <AddPublication
        p={p}
        open={addPub}
        onClose={() => setAddPub(false)}
        onBulk={isCloud ? () => {
          setAddPub(false);
          setBulkPub({ n: Date.now() });
        } : null}
        onExport={() => {
          setAddPub(false);
          setExportPub(true);
        }}
        onAdded={({ page, mirrored, heading }) => {
          setAddPub(false);
          enter("blocks", page);
          p.notify(
            `已加到「${heading || p.labelOf(page)}」最前面並重新編號${mirrored ? "，英文頁也加了" : ""}。確認沒問題後，按上方的${isCloud ? "「發布」" : "「保存」"}。`,
          );
        }}
      />
      <ExportPublications p={p} open={exportPub} onClose={() => setExportPub(false)} />
      {tour && (
        <Tour
          steps={[
            { selector: ".start-open", title: "今天想改什麼", text: "最常做的修改都在這裡：加消息、加論文、換照片、改成員……點大按鈕就直接到要改的地方。" },
            { selector: ".studio-left", title: "左邊：網站的結構", text: "「新增」是最常用的捷徑；「網站」列出每一頁和頁裡的段落；「資料」可開啟學術資料中心，核對招生資訊和論文；「設定」有外觀、分享和舊版本。" },
            { selector: ".editor-canvas .canvas-frame, .editor-canvas", title: "中間：網站預覽", text: "這就是訪客會看到的樣子，電腦和手機並排。直接點文字或照片，就能修改那個地方。" },
            { selector: ".studio-right", title: "右邊：修改欄位", text: "點了預覽或左邊的段落，這裡就會出現可以改的文字、照片和連結。" },
            { selector: ".ai-launcher", title: "AI 助手", text: "不知道去哪裡改，就直接寫想怎麼改，例如「把電話改成 02-1234-5678」。助手會先給你看，按「套用」才會改。" },
            { selector: ".publish-button", title: "改好了就發布", text: "修改會自動存成草稿，只有編輯的人看得到。按「發布」，大家看到的網站才會更新；改錯了可以從「舊版本」找回來。" },
          ]}
          onDone={() => {
            setTour(false);
            if (!startSkipped()) setStart(true);
          }}
        />
      )}
      {isCloud && (
        <NewPapers
          p={p}
          open={papersOpen}
          onClose={() => setPapersOpen(false)}
          onPapers={(found) => {
            setPapersOpen(false);
            setBulkPub({ n: Date.now(), ...found });
          }}
        />
      )}
      {isCloud && p.cloudSite?.platform && <PlatformSync p={p} open={platformOpen} onClose={() => setPlatformOpen(false)} />}
      {isCloud && <FormInbox p={p} open={formOpen} onClose={() => { setFormOpen(false); intake?.reload(); }} />}
      {isCloud && <AskSettings p={p} open={askOpen} onClose={() => setAskOpen(false)} />}
      {isCloud && <SocialPost p={p} open={socialOpen} onClose={() => setSocialOpen(false)} />}
      {isCloud && <AnnualReport p={p} open={reportOpen} onClose={() => setReportOpen(false)} membersPage={membersPage} />}
      {isCloud && (
        <ProfileImport
          p={p}
          open={importOpen}
          welcome={importWelcome}
          onClose={() => {
            setImportOpen(false);
            // Leaving the welcome: the usual start screen (三個步驟 for someone new) takes over.
            if (importWelcome) {
              setImportWelcome(false);
              if (firstOn || !startSkipped()) setStart(true);
            }
          }}
          data={importData}
          setData={(d) => {
            setImportData(d);
            if (d) setFirstLook(true);
          }}
          done={importDone}
          onAsk={(page, text, id) => {
            setImportOpen(false);
            setImportWelcome(false);
            setImportDone((x) => ({ ...x, [id]: true }));
            enter("blocks", page);
            setPendingAsk({ page, text });
          }}
          onPapers={(entries, id) => {
            setImportOpen(false);
            setImportWelcome(false);
            if (id) setImportDone((x) => ({ ...x, [id]: true }));
            // Papers read from a CV (entries), or an ORCID record ({ works, orcid }).
            setBulkPub(Array.isArray(entries) ? { entries, n: Date.now() } : entries?.works ? { works: entries.works, orcid: entries.orcid, n: Date.now() } : { n: Date.now() });
          }}
        />
      )}
      {isCloud && (
        <PasswordDialog
          p={p}
          open={passwordOpen}
          onClose={() => {
            setPasswordOpen(false);
            if (firstOn) setStart(true);
          }}
        />
      )}
      {start && !tour && (isCloud || trial) && (
        <StartScreen
          siteName={p.cloudSite?.name ?? p.project.source.name}
          status={trial?.status ?? startStatus}
          notices={startNotices}
          tiles={startTiles}
          first={firstSteps}
          onClose={() => setStart(false)}
          onTour={trial ? undefined : () => {
            setStart(false);
            setTour(true);
          }}
        />
      )}
      {isCloud && <ScheduleDialog p={p} expected={scheduling} open={!!scheduling} onClose={() => setScheduling(false)} />}
      {isCloud && <ShareDraft p={p} open={sharing} onClose={() => setSharing(false)} />}
      {isCloud && <LabProfile p={p} open={labOpen} onClose={() => setLabOpen(false)} canEdit={!contributor} />}
      {isCloud && !contributor && <TeamDialog p={p} open={teamOpen} onClose={() => setTeamOpen(false)} me={p.cloud?.me?.email} />}
      {p.project?.source.writable && <AutoFix p={p} open={fixOpen} onClose={() => setFixOpen(false)} />}
      {isCloud && (
        <HealthCheck
          p={p}
          open={health}
          onClose={() => setHealth(false)}
          onSaved={setHealthReport}
          onAction={(action) => {
            setHealth(false);
            const first = openComments[openComments.length - 1];
            const actions = {
              news: () => setTab("news"),
              data: () => setTab("data"),
              admissions: () => setAcademicTab("admissions"),
              "paper-pairs": () => setAcademicTab("papers"),
              papers: () => setAddPub(true),
              members: () => membersPage && enter("blocks", membersPage),
              start: () => enter("blocks", homePage),
              publish: () => onPublish(),
              sync: () => setTab("blocks"),
              comments: () => first && enter("blocks", first.page, first.section),
              share: () => setQrOpen(true),
              english: () => p.pages.includes("en/index.html") && enter("blocks", "en/index.html"),
              autofix: () => setFixOpen(true),
            };
            (actions[action] || (() => {}))();
          }}
        />
      )}
      <SemesterWizard
        p={p}
        open={semester}
        page={membersPage}
        onClose={() => setSemester(false)}
        askAi={(text) => setPendingAsk({ page: membersPage, text })}
        onDone={({ graduates, roles, added, mirrored }) => {
          setSemester(false);
          enter("blocks", membersPage);
          p.notify(
            `學期更新完成：${[graduates && graduates + " 人畢業", roles && roles + " 人更新身分", added && added + " 人加入"].filter(Boolean).join("、") || "沒有變更"}${mirrored ? "，英文頁也一起處理了" : ""}。看過沒問題後，按上方的「發布」。`,
          );
        }}
      />
      {isCloud && (
        <QuickPost
          p={p}
          open={quickPost}
          onClose={() => setQuickPost(false)}
          onDone={({ photos }) => {
            setQuickPost(false);
            setTab("news");
            p.notify(`已把消息加到最新消息最前面${photos ? `，${photos} 張照片也放進活動相簿` : ""}。看過沒問題後，按上方的「發布」。`);
          }}
        />
      )}
      {isCloud && p.cloudSite?.url && (
        <QrDialog open={qrOpen} onClose={() => setQrOpen(false)} siteUrl={p.cloudSite.url} page={p.current} label={p.labelOf(p.current)} slug={p.cloudSite.slug} />
      )}
      <ImportPublications
        p={p}
        open={!!bulkPub}
        start={bulkPub}
        onClose={() => {
          setBulkPub(null);
          setOrcidNonce((n) => n + 1);
        }}
        onAdded={({ page, mirrored, heading, count }) => {
          setBulkPub(null);
          setOrcidNonce((n) => n + 1);
          enter("blocks", page);
          p.notify(`已把 ${count} 篇加到「${heading || p.labelOf(page)}」最前面並重新編號${mirrored ? "，英文頁也加了" : ""}。確認沒問題後，按上方的「發布」。`);
        }}
      />
      <Modal
        open={!!published && !formOpen}
        onClose={() => setPublished(null)}
        title={published?.first ? "完成第一次發布！" : "已經發布"}
        description={published?.first ? "訪客現在看到的是你剛改好的網站。之後每次想改什麼，打開網站就會看到「今天想改什麼」。" : "訪客現在看到的是最新的網站（幾秒內更新）。"}
      >
        <PublishedAcademics
          changes={published?.academics}
          siteUrl={p.cloudSite?.url}
          onForm={!contributor && planHas("forms") ? () => setFormOpen(true) : null}
        />
        <div className="published-actions">
          {p.cloudSite?.url && (
            <Button
              onClick={() => {
                window.open(withEditButton(p.cloudSite.url), "_blank", "noopener");
                setPublished(null);
              }}
            >
              <ArrowSquareOut size={18} /> 看網站
            </Button>
          )}
          <Button variant="surface" color="gray" onClick={() => setPublished(null)}>
            繼續修改
          </Button>
        </div>
        {published?.undoId && published.expected.published === p.cloudSite?.published && published.expected.draft === p.cloudSite?.draft && (
          <div className="published-undo">
            <span>發現改錯了？可以讓網站回到發布前的樣子；你剛才的修改會留在草稿裡。</span>
            <Button
              variant="surface"
              color="gray"
              disabled={p.busy}
              onClick={async () => {
                setPublished(null);
                await p.publishCloud(null, { undoId: published.undoId, expected: published.expected, message: "網站已回到發布前的樣子。你的修改還在草稿裡，改好後再按「發布」。" });
              }}
            >
              回到上一版
            </Button>
          </div>
        )}
      </Modal>
      {guide && !tour && <EditorGuide onClose={() => setGuide(false)} offline={!!trial} isCloud={isCloud} hasAlbum={!!p.album?.ok} hasNews={hasNews} hasAi={aiOn} />}
      <div className={"studio-body" + (academicTab ? " ac-open" : tab === "pair" || tab === "data" ? " wide-inspector" : "")}>
        <aside className="studio-left" aria-label="網站結構">
          {intakeNotice && <div className="review-banner intake-banner" role="status">
            <p>{intakeNotice.text}</p>
            <button type="button" className="text-link" onClick={showIntake}>{intakeAction}</button>
          </div>}
          {isCloud && <ReviewBanner key={p.cloudSite?.review?.id ?? p.cloudSite?.review?.at} p={p} onPublish={onPublish} />}
          {isCloud && p.cloudSite?.platform?.pending > 0 && (
            <div className="review-banner platform-banner" role="status">
              <p>
                研究平台有 <strong>{p.cloudSite.platform.pending}</strong> 項更新待發布<span className="muted">（已存成「研究平台同步」版本，因為網站還有其他沒發布的修改，所以沒有自動發布）</span>
              </p>
              <div className="review-actions">
                {!contributor && (
                  <Button size="1" color="orange" onClick={onPublish} disabled={p.busy}>
                    看改了什麼並發布
                  </Button>
                )}
                <button type="button" className="text-link" onClick={() => setPlatformOpen(true)}>
                  同步紀錄
                </button>
              </div>
            </div>
          )}
          {(isCloud || trial) && writable && !contributor && (
            <GettingStarted
              p={p}
              site={trial?.site}
              onGo={(go) => {
                if (go.publish) return trial ? trial.publish() : onPublish();
                if (go.tab) return setTab(go.tab);
                if (go.page) enter("blocks", go.page);
                if (go.papers) {
                  setAddPub(true);
                  p.notify("先把清單裡標著「（範例）」的論文刪掉，再用這裡加入自己的論文；論文多的話按「一次匯入多篇」。");
                } else if (go.page) p.notify("在預覽點標著「（範例）」的文字或範例照片，就能直接修改。");
              }}
            />
          )}
          {isCloud && writable && <OrcidReminder key={orcidNonce} p={p} onOpen={(found) => (p.cloudSite?.papers > 0 && planHas("papers") ? setPapersOpen(true) : setBulkPub({ n: Date.now(), ...found }))} />}
          {writable && quick.length > 0 && (
            <p className="tree-quick">
              <span>新增</span>
              {quick.map((q, i) => (
                <React.Fragment key={q.id}>
                  {i > 0 && <span aria-hidden="true">・</span>}
                  <button type="button" onClick={q.run}>
                    {q.title}
                  </button>
                </React.Fragment>
              ))}
            </p>
          )}
          <section className="tree-group">
            <h2>
              網站
              {p.pair && (
                <span className="tree-lang" role="group" aria-label="語言">
                  <button type="button" className={inEnglish ? "" : "active"} disabled={!p.canNavigate} onClick={() => inEnglish && enter("blocks", p.pair)}>
                    中文
                  </button>
                  <span aria-hidden="true">｜</span>
                  <button type="button" className={inEnglish ? "active" : ""} disabled={!p.canNavigate} onClick={() => !inEnglish && enter("blocks", p.pair)}>
                    English
                  </button>
                </span>
              )}
            </h2>
            <ul className="tree" role="tree" aria-label="頁面">
              {pageList.map((path) => {
                const open = path === p.current;
                return (
                  <li key={path} role="treeitem" aria-expanded={open} aria-selected={open && !academicTab && tab === "blocks"}>
                    <button
                      type="button"
                      className={"tree-page" + (open ? " open" : "")}
                      disabled={!p.canNavigate}
                      aria-busy={p.loadingPage === path}
                      title={path}
                      onClick={() => enter("blocks", path)}
                    >
                      <span className="tree-caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
                      {p.labelOf(path)}
                      {p.dirtyPages.includes(path) && dot("未保存")}
                    </button>
                    {open && (
                      <div className="tree-children">
                        {sections.length === 0 && (
                          <div className="message" role="status">
                            <WarningCircle size={20} />
                            <span>
                              這一頁沒有可編輯的區塊。LabSite 只辨識 <code>&lt;body&gt;</code> 直屬的 <code>&lt;section&gt;</code>
                              ；包在 <code>&lt;main&gt;</code> 或 <code>&lt;div&gt;</code> 裡的區塊目前不會列出。頁面標題與描述仍可在「頁面資訊」修改。
                            </span>
                          </div>
                        )}
                        <SectionList
                          sections={sections}
                          marks={syncMarks}
                          notes={commentCounts}
                          selected={selected}
                          onSelect={(i) => leaveAcademic(() => {
                            p.setSelected(i);
                            p.setFocus(null);
                            showTab("blocks");
                            showStudioPane(studioRef, ".studio-right");
                          })}
                          onMove={p.move}
                          onDuplicate={p.duplicate}
                          onRemove={(i) =>
                            setConfirm({
                              title: "刪除「" + sections[i].title + "」？",
                              description: "會從這一頁移除整個區塊與相鄰分隔線；可用復原找回。",
                              action: () => p.remove(i),
                            })
                          }
                          onAdd={p.library?.sections.length && sections.length ? () => setLibraryOpen(true) : null}
                          onSave={writable ? (i) => setSaving(i) : null}
                        />
                        {writable && (
                          <div className="insert-blocks">
                            <span>{sections.length ? "在選取的區塊後面加入：" : "加入："}</span>
                            {aiOn && (
                              <Button size="1" color="orange" variant="soft" onClick={() => setPromptsOpen(true)}>
                                ＋ 用 AI 寫一段
                              </Button>
                            )}
                            <Button
                              size="1"
                              variant="soft"
                              disabled={!p.canListAssets}
                              onClick={() =>
                                pickPhoto("選一張照片放到這一頁", (src) => {
                                  const all = [...(p.albums?.albums || []).flatMap((a) => a.photos), ...(p.album?.photos || [])];
                                  const caption = all.find((x) => x.src === src)?.caption || "";
                                  p.insertBlock(insertAfter, "photo", { src, caption });
                                })
                              }
                            >
                              ＋ 照片
                            </Button>
                            <Button size="1" variant="soft" disabled={!p.albums} onClick={() => setInsertAlbum(true)}>
                              ＋ 相簿展示
                            </Button>
                            <Button size="1" variant="soft" onClick={() => p.insertBlock(insertAfter, "text", {})}>
                              ＋ 標題與文字
                            </Button>
                            <Button size="1" variant="soft" onClick={() => setEmbedOpen(true)}>
                              ＋ 影片／地圖
                            </Button>
                            <Button size="1" onClick={() => setAnimOpen(true)}>
                              ＋ 動畫元件
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="tree-group">
            <h2>資料</h2>
            <ul className="tree tree-flat">
              <li>
                <button type="button" className={"academic-open" + (academicTab ? " active" : "")} onClick={() => setAcademicTab("admissions")}>
                  學術資料中心 <GraduationCap size={17} />
                </button>
              </li>
              {hasNews && (
                <li>
                  <button type="button" className={tab === "news" ? "active" : ""} onClick={() => setTab("news")}>
                    最新消息 <span className="tree-count">{p.news?.items?.length || ""}</span>
                    {p.siteDirty && dot("未保存")}
                  </button>
                </li>
              )}
              {(p.album?.ok || p.canListAssets) && (
                <li>
                  <button type="button" className={tab === "album" ? "active" : ""} onClick={openPhotos}>
                    活動照片 <span className="tree-count">{p.album?.ok ? p.album.photos.length : ""}</span>
                  </button>
                </li>
              )}
              {isCloud && (
                <li>
                  <button type="button" onClick={() => setHealth(true)}>
                    網站體檢
                  </button>
                </li>
              )}
              {isCloud && p.cloudSite?.platform && (
                <li>
                  <button type="button" onClick={() => setPlatformOpen(true)}>
                    從研究平台同步 {p.cloudSite.platform.pending > 0 && <span className="tree-count">{p.cloudSite.platform.pending}</span>}
                  </button>
                </li>
              )}
              {(publicationPages(p.pages).length > 0 || membersPage) && (
                <li>
                  <button type="button" className={tab === "data" ? "active" : ""} onClick={() => setTab("data")}>
                    論文與成員總表
                  </button>
                </li>
              )}
              <li>
                <button type="button" className={tab === "site" ? "active" : ""} onClick={() => setTab("site")}>
                  研究室資料
                </button>
              </li>
              {p.canListAssets && p.albums && (
                <li>
                  <button type="button" onClick={() => setPhotos({})}>
                    雲端相簿與素材庫
                    {p.albumsDirty && dot("未保存")}
                  </button>
                </li>
              )}
            </ul>
          </section>
          <section className="tree-group">
            <h2>設定</h2>
            <ul className="tree tree-flat">
              {more
                .filter((m) => m.id !== "news" && m.id !== "site")
                .map((m) => (
                  <li key={m.id}>
                    <button type="button" className={tab === m.id ? "active" : ""} onClick={() => setTab(m.id)}>
                      {m.title}
                      {m.mark}
                    </button>
                  </li>
                ))}
              {isCloud && (
                <li>
                  <button type="button" className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>
                    舊版本
                  </button>
                </li>
              )}
            </ul>
          </section>
        </aside>
        {academicTab ? (
          <AcademicCenter
            p={p}
            intake={intake}
            initial={academicTab}
            device={device}
            setDevice={setDevice}
            saveHint={trial ? "回到編輯器按「保存」，再用「模擬發布」核對訪客版。" : undefined}
            onPending={setAcademicPending}
            setConfirm={setConfirm}
            onClose={() => leaveAcademic(() => studioRef.current?.querySelector(".academic-open")?.focus({ preventScroll: true }))}
            onOpen={(page, section) => enter("blocks", page, section)}
            onTable={publicationPages(p.pages).length || membersPage ? () => setTab("data") : null}
            onAdd={publicationPages(p.pages).length ? () => leaveAcademic(() => setAddPub(true)) : null}
          />
        ) : (
        <aside className="studio-right inspector" aria-label="修改選到的內容">
          {tab !== "blocks" && (
            <div className="studio-panel-head">
              <button type="button" onClick={() => setTab("blocks")}>
                <CaretLeft size={14} /> 回到內容
              </button>
              <strong>{PANEL_TITLES[tab]}</strong>
            </div>
          )}
          {tab === "pages" ? (
            <div className="inspector-body">
              <PagesPanel p={p} writable={writable} openPage={switchPage} setConfirm={setConfirm} />
            </div>
          ) : tab === "history" && isCloud ? (
            <div className="inspector-body">
              <CloudHistory p={p} setConfirm={setConfirm} />
            </div>
          ) : tab === "theme" && (p.theme || p.textSize?.available) ? (
            <div className="inspector-body">
              <ColorPanel p={p} writable={writable} />
              <TextSizePanel p={p} writable={writable} />
              {p.theme && <SiteThemePanel p={p} />}
            </div>
          ) : tab === "data" ? (
            <div className="inspector-body">
              <ContentTables
                p={p}
                writable={writable}
                setConfirm={setConfirm}
                onOpen={(page, section) => enter("blocks", page, section)}
              />
            </div>
          ) : tab === "news" && p.news ? (
            <div className="inspector-body">
              <NewsPanel p={p} writable={writable} setConfirm={setConfirm} />
            </div>
          ) : tab === "album" && p.album?.ok ? (
            <div className="inspector-body">
              <AlbumPanel
                p={p}
                writable={writable}
                galleryPage={p.pages.find((x) => /(^|\/)gallery\.html$/.test(x) && x.startsWith("en/") === p.current.startsWith("en/"))}
                openPage={switchPage}
                setConfirm={setConfirm}
              />
            </div>
          ) : tab === "site" ? (
            <div className="inspector-body">
              <SiteDataPanel
                siteData={p.siteData}
                siteDirty={p.siteDirty}
                setSiteField={p.setSiteField}
                saveSiteData={p.saveSiteData}
                writable={writable}
                busy={p.busy}
                autosave={p.autosave.on}
              />
              {p.canListAssets && writable && <RelocatePanel p={p} writable={writable} setConfirm={setConfirm} />}
            </div>
          ) : tab === "pair" ? (
            <>
              <div className="inspector-body">
                <PairPanel p={p} selected={selected} />
              </div>
            </>
          ) : tab === "head" ? (
            <div className="inspector-body">
              {head && (
                <>
                  <Field label="頁面標題（瀏覽器分頁與分享標題）" value={head.title} onChange={(title) => p.setHead({ title })} />
                  <Field
                    label="頁面描述（搜尋引擎與分享摘要）"
                    value={head.description}
                    area
                    rows={3}
                    onChange={(description) => p.setHead({ description })}
                  />
                  <p className="small-note">同步更新 og 與 twitter 的對應標籤。</p>
                  {p.canListAssets && (
                    <div className="share-image">
                      <span className="field-label">分享預覽圖（貼到 LINE、Facebook 時出現的圖）</span>
                      {head.image ? (
                        <div className="share-image-row">
                          <Thumb p={p} src={assetOf(head.image)} />
                          <code title={head.image}>{head.image.split("/").pop()}</code>
                        </div>
                      ) : (
                        <p className="small-note">這一頁還沒有分享預覽圖。</p>
                      )}
                      <Button
                        size="1"
                        variant="soft"
                        disabled={!writable}
                        onClick={() => pickPhoto("選分享預覽圖", (path) => p.setHead({ image: shareUrl(path) }))}
                      >
                        從雲端相簿選
                      </Button>
                      <p className="small-note">建議用橫式照片（約 1200×630）。每一頁可以不同。</p>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              <div className="inspector-body">
                <h3 className="inspector-subtitle">
                  {sections[selected]?.title}
                  <span className="muted">{sections[selected]?.kind}</span>
                </h3>
                {writable && <SyncNote items={syncHere} onAsk={askAi} onDismiss={p.dismissSync} onOpenPage={(path) => enter("blocks", path)} aiOn={aiOn} inEnglish={!!p.current?.startsWith("en/")} />}
                {!p.theme?.vars["--motion"] && parsed && sections[selected] && (
                  <EntrancePicker section={sectionElements(parsed.doc)[selected]} disabled={!writable} onChange={(v) => p.setEntrance(selected, v)} />
                )}
                {p.theme?.vars["--motion"] && parsed && sections[selected] && (
                  <label className="page-picker motion-picker">
                    <span>進場動畫</span>
                    <select value={sectionMotion(parsed.doc, selected)} onChange={(e) => p.setMotion(selected, e.target.value)} disabled={!writable}>
                      <option value="">跟隨全站設定</option>
                      <option value="fade">淡入</option>
                      <option value="rise">上升</option>
                      <option value="slide">從左滑入</option>
                      <option value="stagger">項目依序出現</option>
                      <option value="none">不要動畫</option>
                    </select>
                  </label>
                )}
                {albumBlockInfo && (
                  <AlbumBlockSettings
                    p={p}
                    block={albumBlockInfo}
                    writable={writable}
                    openManager={() => setPhotos({})}
                    onChange={(name, value) => p.setAttr(selected, albumBlockInfo.path, name, value)}
                  />
                )}
                <FieldInspector
                  html={p.html}
                  index={selected}
                  focus={p.focus}
                  grabFocus={grabFocus}
                  setFocus={p.setFocus}
                  setText={p.setText}
                  setAttr={p.setAttr}
                  setFx={writable ? p.setButtonMotion : null}
                  describe={aiOn ? (src) => p.ai.describePhoto(src, { page: p.current }) : null}
                  lang={inEnglish ? "en" : "zh"}
                  replaceImage={p.replaceImage}
                  openLibrary={p.canListAssets ? (index, path) => pickPhoto("選一張照片放進這個欄位", (asset) => p.useAsset(index, path, asset)) : null}
                  writable={writable}
                  busy={p.busy}
                  addItem={p.addItem}
                  removeItem={p.removeItem}
                  moveItem={p.moveItem}
                  setConfirm={setConfirm}
                />
                {/* Below the fields: someone new looks for the text to change first. */}
                {isCloud && <Comments p={p} page={p.current} sections={sections} selected={selected} me={p.cloud.me?.email} teacher={!contributor} />}
              </div>
            </>
          )}
        </aside>
        )}
        <LibraryPanel p={p} sections={sections} selected={selected} open={libraryOpen} onClose={() => setLibraryOpen(false)} />
        <AddToLibrary p={p} section={sections[saving]} index={saving} open={saving !== null} onClose={() => setSaving(null)} />
        <CloudAlbums p={p} open={!!photos} onPick={photos?.pick} pickTitle={photos?.title} onClose={() => setPhotos(null)} setConfirm={setConfirm} />
        <EmbedDialog
          open={embedOpen}
          onClose={() => setEmbedOpen(false)}
          where={sections.length ? "插在「" + (sections[selected]?.title || "") + "」後面" : "插在頁面開頭"}
          onInsert={(opts) => p.insertBlock(insertAfter, "embed", opts)}
        />
        {aiOn && (
          <AssistantDock
            open={aiOpen}
            onOpen={() => setAiOpen(true)}
            onClose={() => setAiOpen(false)}
            where={[p.labelOf(p.current), sections[selected]?.title].filter(Boolean).join(" › ")}
          >
            <Assistant p={p} selected={selected} sections={sections} open={aiOpen} seed={aiSeed} onOpen={() => setAiOpen(true)} onAudit={isCloud ? () => setHealth(true) : null} onPins={setPins} />
          </AssistantDock>
        )}
        <PromptBank
          open={promptsOpen}
          onClose={() => setPromptsOpen(false)}
          where={sections.length ? "放在「" + (sections[selected]?.title || "") + "」後面" : "放在頁面開頭"}
          onPick={(text) => setAiSeed({ text, n: Date.now() })}
        />
        <AnimationLibrary
          open={animOpen}
          onClose={() => setAnimOpen(false)}
          where={sections.length ? "插在「" + (sections[selected]?.title || "") + "」後面" : "插在頁面開頭"}
          onInsert={(id) => p.insertBlock(insertAfter, "catalog", { id })}
        />
        <InsertAlbumDialog
          p={p}
          open={insertAlbum}
          onClose={() => setInsertAlbum(false)}
          openManager={() => setPhotos({})}
          onInsert={(opts) => p.insertBlock(insertAfter, "album", opts)}
        />
        {!academicTab && <SitePreview
          html={p.colors?.previewing ? applyColorMap(p.html, p.colors.map).text : p.html}
          pagePath={p.current}
          source={p.previewSource}
          cache={p.cache}
          scrolls={p.scrolls}
          pages={p.pages}
          selected={selected}
          focus={p.focus}
          pins={pins}
          onSelect={(i, path, typing) => {
            setGrabFocus(!typing);
            setTab("blocks");
            p.setSelected(i);
            p.setFocus(path);
            if (!typing) showStudioPane(studioRef, ".studio-right");
          }}
          onNavigate={switchPage}
          onDropImage={writable ? (i, path, file) => p.replaceImage(i, path, file) : null}
          onInline={writable ? p.inlineEdit : null}
          onInlineBroken={(empty) => p.notify(empty
            ? "這段文字已還原。若要清空內容，請從對應的欄位修改。"
            : "這段文字裡的格式被刪掉了，已還原。請在對應的文字欄位修改。")}
          canPlayMotion={!!p.theme?.vars["--motion"]}
          // 中英對照 takes the room of the second preview.
          device={tab === "pair" && device === "both" ? "auto" : device}
          setDevice={setDevice}
        />}
      </div>
    </div>
  );
}
