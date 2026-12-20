// The whole app when served by LabSite Cloud: no demo workspace, no folder or
// GitHub options — a teacher signs in, sees their sites, edits, publishes.
import React, { useEffect, useState } from "react";
import { Button, Badge, AlertDialog } from "@radix-ui/themes";
import {
  Stack,
  CheckCircle,
  CalendarCheck,
  CaretRight,
  X,
  WarningCircle,
  ArrowSquareOut,
  PencilSimple,
  SignOut,
  UsersThree,
  DownloadSimple,
  GithubLogo,
  Plus,
  Trash,
  LinkSimple,
  Copy,
  SquaresFour,
  ChartBar,
  Sparkle,
} from "@phosphor-icons/react";
import { Field } from "../components/ui";
import Project from "./Project";
import { useIntakeReview } from "../hooks/useIntakeReview";
import UiSize from "../components/UiSize";
import DeviceLogin from "../components/DeviceLogin";
import SiteStats from "../components/SiteStats";
import SiteWizard from "../components/SiteWizard";
import { BuildInviteCard, BuildWelcome } from "../components/BuildInvite";
import { PlanLine, PlanPanel } from "../components/PlanSettings";
import AdminOverview from "../components/AdminOverview";
import { PasswordLoginForm, PasswordDialog, PasswordButton } from "../components/PasswordLogin";
import AiSettings from "../components/AiSettings";
import DesignGallery from "../components/DesignGallery";
import { editRequest, withEditButton } from "../site/cloud.js";
import { STYLE_PACKS } from "../site/stylePacks.js";

const fmt = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(t) : "");

// Makes a one-time sign-in link for an email and shows it ready to copy.
function InviteLink({ p, email, label = "登入連結", onMade }) {
  const [link, setLink] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const make = async () => {
    setError(null);
    setCopied(false);
    try {
      setLink(await p.cloudCalls.createInvite(email));
      onMade?.();
    } catch (e) {
      setError(e.message);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="invite-link">
      <Button size="1" variant="soft" onClick={make} disabled={!email}>
        <LinkSimple size={14} /> {link ? "重新產生" : label}
      </Button>
      {link && (
        <>
          <div className="invite-row">
            <input readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label={"給 " + link.email + " 的登入連結"} />
            <Button size="1" onClick={copy}>
              <Copy size={14} /> {copied ? "已複製" : "複製"}
            </Button>
          </div>
          <span className="small-note">
            把連結傳給 {link.email}。只能用一次，{fmt(link.expiresAt)} 前有效。登入後持續使用不會被登出；換裝置時，老師可以自己按「其他裝置登入」。
          </span>
        </>
      )}
      {error && <span className="error-text small-note">{error}</span>}
    </div>
  );
}

// 還沒用過的登入連結: every link that would still sign someone in, each with 撤銷
// (sent to the wrong person, or not needed any more). tick: reload when it changes.
const LONG_LIVED = 366 * 24 * 3600 * 1000;
const dateOnly = (t) => new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium" }).format(t);
function OpenInvites({ p, tick }) {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const load = () =>
    p.cloudCalls
      .openInvites()
      .then((r) => setList(r.invites))
      .catch((e) => setNote({ ok: false, text: e.message }));
  useEffect(() => {
    load();
  }, [tick]);
  const revoke = async (x) => {
    setBusy(x.id);
    setNote(null);
    try {
      setList((await p.cloudCalls.revokeInvite(x.id)).invites);
      setNote({ ok: true, text: `已撤銷給 ${x.email} 的連結，這條連結現在打不開了。` });
    } catch (e) {
      setNote({ ok: false, text: e.message });
      load();
    } finally {
      setBusy(null);
    }
  };
  const me = p.cloud.me.email;
  return (
    <div className="build-invite-list open-invites">
      <div className="open-invites-head">
        <h4>還沒用過的登入連結{list?.length ? `（${list.length} 條）` : ""}</h4>
        <button type="button" className="text-link" onClick={load}>
          重新整理
        </button>
      </div>
      <p className="small-note">這些連結還能用來登入。傳錯人或不需要了，按「撤銷」，連結立刻失效；之後要用再產生一條新的。已經登入的人不受影響。</p>
      {list === null && !note && <p className="small-note muted">讀取中</p>}
      {list?.length === 0 && <p className="small-note muted">目前沒有還沒用過的連結。</p>}
      {list?.length > 0 && (
        <ul>
          {list.map((x) => {
            const long = x.expiresAt - Date.now() > LONG_LIVED;
            return (
              <li key={x.id}>
                <span className="open-invite-email">{x.email}</span>
                {x.kind === "device" ? <span className="build-state">換裝置用</span> : x.by !== me && <span className="muted">{x.by === "cli" ? "用指令產生" : `由 ${x.by} 產生`}</span>}
                <span className="muted">{dateOnly(x.createdAt)}產生</span>
                <span className={long ? "plan-low" : "muted"}>{long ? `到 ${dateOnly(x.expiresAt)} 才到期，沒在用請撤銷` : x.kind === "device" ? `${fmt(x.expiresAt)} 到期` : `${dateOnly(x.expiresAt)}到期`}</span>
                <Button size="1" variant="soft" color="red" onClick={() => revoke(x)} disabled={busy === x.id} aria-label={"撤銷給 " + x.email + " 的登入連結"}>
                  {busy === x.id ? "處理中" : "撤銷"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {note && (
        <span className={(note.ok ? "settings-ok" : "error-text") + " small-note"} role="status">
          {note.text}
        </span>
      )}
    </div>
  );
}

function InviteCard({ p }) {
  const [email, setEmail] = useState("");
  const [tick, setTick] = useState(0);
  return (
    <section className="open-card">
      <LinkSimple size={28} />
      <h3>產生登入連結</h3>
      <p>給任何一個 Email 一條一次性的登入連結，例如你自己在另一台電腦登入時用。要讓老師編輯網站，請在網站卡片的「成員」把他加入。</p>
      <input
        className="invite-email"
        type="email"
        placeholder="Email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        aria-label="要產生登入連結的 Email"
      />
      <InviteLink p={p} email={email.trim()} label="產生連結" onMade={() => setTick((t) => t + 1)} />
      <OpenInvites p={p} tick={tick} />
    </section>
  );
}

function Members({ p, site }) {
  const [members, setMembers] = useState(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    p.cloudCalls
      .site(site.id)
      .then((d) => setMembers(d.members || []))
      .catch((e) => setError(e.message));
  }, [site.id]);
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      setMembers((await fn()).members);
      setEmail("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cloud-members">
      <strong>
        <UsersThree size={16} /> 可以編輯的人
      </strong>
      {members === null && !error && <span className="small-note">讀取中…</span>}
      {members?.length === 0 && <span className="small-note">還沒有成員；只有管理者能編輯。</span>}
      <ul>
        {members?.map((m) => (
          <li key={m.email}>
            <div className="member-row">
              <span>{m.email}</span>
              <select
                className="member-role"
                aria-label={m.email + " 的身分"}
                value={m.role === "contributor" ? "contributor" : "editor"}
                disabled={busy}
                onChange={(e) => run(() => p.cloudCalls.setMemberRole(site.id, m.email, e.target.value))}
              >
                <option value="editor">老師（可以發布）</option>
                <option value="contributor">學生、助理（要老師核准）</option>
              </select>
              <button
                className="icon-link"
                aria-label={"移除 " + m.email}
                disabled={busy}
                onClick={() => run(() => p.cloudCalls.removeMember(site.id, m.email))}
              >
                <Trash size={15} />
              </button>
            </div>
            {p.cloud.me.via !== "access" && <InviteLink p={p} email={m.email} />}
          </li>
        ))}
      </ul>
      <form
        className="cloud-inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) run(() => p.cloudCalls.addMember(site.id, email.trim()));
        }}
      >
        <input type="email" placeholder="老師或學生的 Email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="新增成員 Email" />
        <Button size="1" type="submit" disabled={busy || !email.trim()}>
          <Plus size={14} /> 加入
        </Button>
      </form>
      {error && <span className="error-text small-note">{error}</span>}
    </div>
  );
}

// Skip cards the user never sees, including the home screen briefly mounted
// before a single-site teacher goes straight into the editor.
function SiteIntake({ p, site }) {
  const marker = React.useRef(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (p.busy || visible) return;
    if (!window.IntersectionObserver) { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    });
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [p.busy, visible]);
  const tracker = useIntakeReview(p.cloudCalls, visible ? site : null);
  const next = tracker?.data?.review?.nextDate;
  const text = tracker?.error ? "暫時無法核對公開版招生資訊" : tracker?.notice?.text || (next && "下次核對招生資訊 " + next);
  const action = tracker?.error ? "重試" : "核對招生狀態";
  return <div ref={marker}>
    {text && <button type="button" disabled={p.busy} className={"intake-action" + (tracker.notice || tracker.error ? " attention" : "")}
      aria-label={action} aria-description={site.name + " · " + text}
      onClick={tracker.error ? tracker.reload : () => p.openCloud(site, undefined, 0, { reviewIntake: true })}>
      {tracker.error ? <WarningCircle size={22} /> : <CalendarCheck size={22} />}
      <span>{text}</span>
      <strong>{action}<CaretRight size={15} /></strong>
    </button>}
  </div>;
}

function SiteCard({ p, site, admin }) {
  const [manage, setManage] = useState(false);
  const [stats, setStats] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const backup = site.backup || {};
  return (
    <section className="site-row">
      <div className="site-row-main">
        <div className="site-row-text">
          <h3>{site.name}</h3>
          <p className={site.unpublished ? "site-row-state pending" : "site-row-state"}>
            {site.review?.status === "waiting" && site.role === "editor"
              ? `${site.review.by.split("@")[0]} 請你看看並發布`
              : site.review?.status === "waiting"
                ? "已送給老師，等待核准發布"
                : site.review?.status === "returned" && site.role !== "editor"
                  ? "老師退回了，請看留言"
                  : site.schedule && !site.schedule.error
                    ? "已預約 " + new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(site.schedule.at) + " 發布"
                    : site.unpublished
                    ? "有修改尚未發布，訪客看到的還是舊的"
                    : "已保存的修改都已發布"}
            {site.url && (
              <>
                　・　
                <a href={site.url} target="_blank" rel="noreferrer">
                  {site.url.replace(/^https?:\/\//, "")}
                </a>
              </>
            )}
          </p>
          <PlanLine plan={site.plan} />
          {site.published && <SiteIntake p={p} site={site} />}
          {site.inbox > 0 && <p className="site-health">有 {site.inbox} 筆新的報名／詢問，打開「修改」就能看。</p>}
          {site.platform?.pending > 0 && <p className="site-health">研究平台有 {site.platform.pending} 項更新待發布，打開「修改」看過後按「發布」。</p>}
          {site.papers > 0 && <p className="site-health">ORCID 有 {site.papers} 篇新論文還沒放上網站，打開「修改」就能加入。</p>}
          {site.health && (
            <p className={"site-health" + (site.health.score >= 85 ? " good" : site.health.score >= 60 ? " ok" : "")}>
              體檢 {site.health.score} 分（{new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric" }).format(site.health.at)}）
              {site.health.top?.[0] && <span>・先處理：{site.health.top[0].title}</span>}
              {Date.now() - site.health.at > 30 * 86400000 && <span className="muted">・超過一個月沒體檢</span>}
            </p>
          )}
          {admin && (
            <p className={"cloud-backup" + (backup.status === "error" ? " error-text" : "")}>
              <GithubLogo size={14} /> 私人備份　
              {backup.status === "ok"
                ? "已備份到最新（" + fmt(backup.at) + "）"
                : backup.status === "partial"
                  ? "備份中，" + backup.error
                  : backup.status === "pending" ? "等待核對備份版本與位置"
                  : backup.status === "error"
                    ? "失敗（" + backup.error + "）"
                    : backup.status === "skipped"
                      ? "尚未啟用，請在平台設定檢查權杖與目的地"
                      : "等待第一次備份（每小時自動檢查）"}
            </p>
          )}
        </div>
        <div className="button-row">
          {admin && site.plan && (
            <Button size="3" variant="surface" color="gray" onClick={() => setPlanOpen(!planOpen)} aria-expanded={planOpen}>
              <Sparkle size={18} /> 方案
            </Button>
          )}
          {admin && (
            <Button size="3" variant="surface" color="gray" onClick={() => setManage(!manage)} aria-expanded={manage}>
              <UsersThree size={18} /> 成員
            </Button>
          )}
          <Button size="3" variant="surface" color="gray" onClick={() => setStats(!stats)} aria-expanded={stats}>
            <ChartBar size={18} /> 造訪
          </Button>
          <Button size="3" variant="surface" color="gray" asChild>
            <a href={p.cloudCalls.exportUrl(site.id, "published")} download title="下載整個網站的檔案">
              <DownloadSimple size={18} /> 下載
            </a>
          </Button>
          {site.url && (
            <Button size="3" variant="surface" color="gray" asChild>
              <a href={withEditButton(site.url)} target="_blank" rel="noreferrer" title="打開公開的網站。這個瀏覽器會在網站左下角看到「編輯這一頁」。">
                <ArrowSquareOut size={18} /> 看網站
              </a>
            </Button>
          )}
          <Button size="3" onClick={() => p.openCloud(site)} disabled={p.busy}>
            <PencilSimple size={18} /> 修改
          </Button>
        </div>
      </div>
      {admin && planOpen && site.plan && <PlanPanel p={p} site={site} />}
      {stats && <SiteStats p={p} site={site} />}
      {admin && manage && <Members p={p} site={site} />}
    </section>
  );
}

function ImportCard({ p }) {
  const [form, setForm] = useState({ github: "", slug: "", name: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const guess = (repo) => (repo.split("/").pop() || "").replace(/\.git$/, "").toLowerCase().replace(/[^a-z0-9-]/g, "-");
  return (
    <section className="open-card cloud-import">
      <GithubLogo size={28} />
      <h3>從 GitHub 匯入網站</h3>
      <p>將網站複製到雲端，之後老師就能在這裡編輯與發布。匯入後，請到「平台設定」核對私人備份的位置與版本。</p>
      <form
        className="cloud-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await p.cloudCalls.importSite({
              github: form.github,
              slug: form.slug || guess(form.github),
              name: form.name || guess(form.github),
            });
            await p.refreshCloud();
            setForm({ github: "", slug: "", name: "" });
            p.notify?.(`已匯入「${r.site.name}」，共 ${r.files} 個檔案。`);
          } catch (err) {
            setError(err.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="GitHub 儲存庫" value={form.github} onChange={set("github")} placeholder="bobyu89/sung-lab-website" required />
        <Field label="網址代稱（小寫英文、數字、連字號）" value={form.slug} onChange={set("slug")} placeholder={guess(form.github) || "sung-lab"} />
        <Field label="網站名稱" value={form.name} onChange={set("name")} placeholder="宋建美老師研究室" />
        <Button size="3" type="submit" disabled={busy || !form.github.trim()}>
          {busy ? "匯入中…" : "匯入"}
        </Button>
      </form>
      {error && <span className="error-text small-note">{error}</span>}
    </section>
  );
}

// Starts a new lab site from one of the templates shipped with the editor.
function HomeTabs({ view, setView }) {
  return (
    <div className="segmented home-tabs" role="tablist" aria-label="首頁內容">
      {[
        ["sites", "網站"],
        ["overview", "總覽"],
      ].map(([id, label]) => (
        <button key={id} role="tab" aria-selected={view === id} className={view === id ? "active" : ""} onClick={() => setView(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

function CloudHome({ p, onSetPassword, setConfirm }) {
  const me = p.cloud.me;
  const [view, setView] = useState("sites");
  const [wizard, setWizard] = useState(false);
  // 設計展示廊, and the design picked there for the wizard to start from.
  const [gallery, setGallery] = useState(false);
  const [startPack, setStartPack] = useState(null);
  const mayBuild = !!(me.admin || me.build || me.canCreate);
  // A teacher with one site goes straight into it once per visit (the site
  // list is one click away from the editor's back arrow).
  // 編輯這一頁 on the public site: open that site at that page and block.
  const [asked] = useState(() => editRequest(location, history, true));
  useEffect(() => {
    if (!asked) return;
    const site = me.sites.find((x) => x.slug === asked.slug);
    try {
      sessionStorage.setItem("labsite.autoopen", "1");
    } catch {
      /* private window */
    }
    if (!site) return p.notify?.(`這個帳號不能編輯「${asked.slug}」這個網站。請用該網站成員的帳號登入。`);
    p.openCloud(site, asked.page, asked.section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.email]);
  useEffect(() => {
    if (asked || me.admin || me.build || me.sites.length !== 1 || p.busy) return;
    try {
      if (sessionStorage.getItem("labsite.autoopen") === "1") return;
      sessionStorage.setItem("labsite.autoopen", "1");
    } catch {
      return;
    }
    p.openCloud(me.sites[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.sites.length]);
  if (me.admin && view === "ai") return <AiSettings p={p} onBack={() => setView("sites")} setConfirm={setConfirm} />;
  if (me.admin && view === "overview")
    return (
      <>
        <div className="page-heading compact home-heading">
          <div>
            <h1>總覽</h1>
            <p>所有網站的狀態、誰可以編輯、最近發生了什麼。只有管理者看得到。</p>
          </div>
          <HomeTabs view={view} setView={setView} />
        </div>
        <AdminOverview p={p} />
      </>
    );
  return (
    <>
      <div className="page-heading compact home-heading">
        <div>
          <h1>我的網站</h1>
          <p>
            選一個網站開始修改。修改會自動存成草稿；按「發布」後，網站才會更新給所有人看。第一次使用？請看
            <a className="text-link" href="/manual.html" target="_blank" rel="noopener">
              操作手冊
            </a>
            。平台如何處理資料，請看{" "}
            <a className="text-link" href="/legal/privacy" target="_blank" rel="noopener">
              隱私權政策
            </a>{" "}
            與{" "}
            <a className="text-link" href="/legal/terms" target="_blank" rel="noopener">
              服務條款
            </a>
            。
          </p>
        </div>
        {me.admin && <HomeTabs view={view} setView={setView} />}
        {mayBuild && (
          <SiteWizard
            p={p}
            open={wizard}
            startPack={startPack}
            onClose={() => {
              setWizard(false);
              setStartPack(null);
            }}
          />
        )}
        {mayBuild && (
          <DesignGallery
            p={p}
            open={gallery}
            onClose={() => setGallery(false)}
            canWizard={!!me.ai}
            canQuick={me.admin}
            needPassword={!!me.build && me.via === "session" && !me.hasPassword}
            onSetPassword={() => {
              setGallery(false);
              onSetPassword();
            }}
            onStart={(id) => {
              setStartPack(id);
              setGallery(false);
              setWizard(true);
            }}
          />
        )}
      </div>
      {me.build && (
        <BuildWelcome me={me} compact={me.sites.length > 0} onSetPassword={onSetPassword} onStart={() => setWizard(true)} onBrowse={() => setGallery(true)} />
      )}
      {me.canCreate && !me.build && (
        <div className="message build-banner" role="status">
          <Sparkle size={20} />
          <span>
            <strong>你的 Max 方案還可以再建立 {me.canCreate.left} 個網站</strong>，例如研究計畫或研討會的網站。用 AI 精靈回答幾個問題就好，AI 點數和主要網站共用。
          </span>
          <Button size="2" variant="surface" color="gray" onClick={() => setGallery(true)}>
            先看設計
          </Button>
          <Button size="2" onClick={() => setWizard(true)}>
            再建立一個網站
          </Button>
        </div>
      )}
      {me.via === "session" && !me.hasPassword && !me.build && (
        <div className="message password-nudge" role="status">
          <span>
            <strong>設定一組密碼</strong>，之後換電腦或用手機，只要輸入 Email 和密碼就能登入。
          </span>
          <Button size="2" onClick={onSetPassword}>
            設定密碼
          </Button>
        </div>
      )}
      {p.error && (
        <div className="message error" role="alert">
          <WarningCircle size={20} />
          <span>{p.error}</span>
          <button onClick={() => p.setError(null)}>關閉</button>
        </div>
      )}
      {me.sites.length === 0 && !me.admin && !me.build && (
        <div className="message" role="status">
          <WarningCircle size={20} />
          <span>你的帳號（{me.email}）還沒有被加入任何網站，請聯絡管理者把你加入。</span>
        </div>
      )}
      <div className="site-list">
        {me.sites.map((s) => (
          <SiteCard key={s.id} p={p} site={s} admin={me.admin} />
        ))}
        {me.sites.length === 0 && me.admin && <p className="muted site-list-empty">還沒有網站。用下面的「新增網站」建立第一個。</p>}
      </div>
      {me.admin && (
        <section className="admin-tools">
          <h2>管理者</h2>
          <button type="button" className="admin-link" onClick={() => setView("ai")}>
            <span>平台設定（AI 助手、GitHub 備份）</span>
            <span className="muted">{me.ai ? "AI 已開啟" : "AI 尚未設定金鑰"}</span>
          </button>
          <button type="button" className="admin-link wizard-open" onClick={() => setWizard(true)}>
            <span>
              <Sparkle size={16} /> 建立新網站：AI 精靈一步一步帶（推薦）
            </span>
            <span className="muted">認識研究室 → 網站結構 → 風格 → 內容初稿 → 建立</span>
          </button>
          {me.via !== "access" && (
            <details>
              <summary>邀請老師自己建立網站（傳一條連結，老師註冊後用 AI 精靈建網站）</summary>
              <BuildInviteCard p={p} />
            </details>
          )}
          <button type="button" className="admin-link" onClick={() => setGallery(true)}>
            <span>
              <SquaresFour size={16} /> 設計展示廊：看過每一套設計再開始
            </span>
            <span className="muted">{STYLE_PACKS.length} 套設計的實際樣子 → 用 AI 精靈建立，或直接用範例文字建立</span>
          </button>
          <details>
            <summary>從 GitHub 匯入網站</summary>
            <ImportCard p={p} />
          </details>
          {me.via !== "access" && (
            <details>
              <summary>產生登入連結、撤銷還沒用過的連結</summary>
              <InviteCard p={p} />
            </details>
          )}
        </section>
      )}
    </>
  );
}

export default function CloudShell({ p, notice, setNotice, device, setDevice, trial }) {
  const [confirm, setConfirm] = useState(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const me = p.cloud.me;
  const signedOut = p.cloud.status === "signed-out";
  return (
    <div className="app-shell cloud-shell">
      <header className="topbar cloud-topbar">
        <a
          className="brand"
          href={trial ? "#studio" : "/"}
          onClick={async (e) => {
            e.preventDefault();
            if (trial) return trial.options();
            if (!p.project) return;
            // Cloud sites store what was typed first; only unsaved looks still need a decision.
            const auto = p.autosave;
            const stored = auto.on && auto.pending ? await p.flushAutosave() : true;
            const left = auto.on ? !stored || !!p.textSize?.dirty : p.anyDirty;
            if (left)
              setConfirm({
                title: "回到網站列表？",
                description: "有尚未保存的修改，離開後會遺失。",
                action: p.closeProject,
              });
            else p.closeProject();
          }}
        >
          <span className="brand-mark">
            <Stack size={24} weight="bold" />
          </span>
          <span>
            LabSite<span className="brand-studio">STUDIO</span>
          </span>
        </a>
        {trial && <div className="cloud-user"><UiSize />{trial.header}</div>}
        {me && (
          <div className="cloud-user">
            <UiSize />
            {me.via === "session" && <PasswordButton hasPassword={me.hasPassword} onClick={() => setPasswordOpen(true)} />}
            {me.via !== "access" && <DeviceLogin p={p} />}
            <span>{me.email}</span>
            {me.admin && (
              <Badge variant="soft" color="gray">
                管理者
              </Badge>
            )}
            <button
              className="icon-link"
              aria-label="登出"
              title="登出"
              onClick={async () => {
                if (me.via === "access") return void (location.href = "/cdn-cgi/access/logout");
                try {
                  await p.cloudCalls.logout();
                } finally {
                  location.reload();
                }
              }}
            >
              <SignOut size={19} />
            </button>
          </div>
        )}
      </header>
      <main id="main" tabIndex={-1} className={"main-content " + (p.project ? "editor-main" : "")}>
        {signedOut ? (
          <div className="signed-out">
            <h1>登入</h1>
            <p className="signed-out-lead">用 Email 和密碼登入，修改自己研究室的網站。</p>
            {p.cloud.error && p.cloud.error !== "請先登入。" && (
              <div className="message error" role="alert">
                <WarningCircle size={20} />
                <span>{p.cloud.error}</span>
              </div>
            )}
            <PasswordLoginForm
              onLogin={async (email, password) => {
                await p.cloudCalls.passwordLogin(email, password);
                location.reload();
              }}
            />
            <div className="signed-out-help">
              <p>
                <strong>第一次使用、還沒設定密碼，或忘記密碼？</strong>請打開管理者傳給你的登入連結，登入後按右上角「設定密碼」。
              </p>
              <p>
                <strong>另一台裝置已經登入？</strong>在那台裝置按右上角「其他裝置登入」，用這台的相機掃 QR code 也可以。
              </p>
            </div>
            <p className="legal-links">
              登入即表示同意{" "}
              <a className="text-link" href="/legal/terms">
                服務條款
              </a>{" "}
              與{" "}
              <a className="text-link" href="/legal/privacy">
                隱私權政策
              </a>
              。
            </p>
          </div>
        ) : p.project ? (
          <Project p={p} device={device} setDevice={setDevice} setConfirm={setConfirm} trial={trial} />
        ) : (
          <CloudHome p={{ ...p, notify: setNotice }} onSetPassword={() => setPasswordOpen(true)} setConfirm={setConfirm} />
        )}
      </main>
      {me && <PasswordDialog p={p} open={passwordOpen} onClose={() => setPasswordOpen(false)} />}
      <AlertDialog.Root open={!!confirm} onOpenChange={(v) => !v && setConfirm(null)}>
        <AlertDialog.Content maxWidth="460px">
          <AlertDialog.Title>{confirm?.title}</AlertDialog.Title>
          <AlertDialog.Description>{confirm?.description}</AlertDialog.Description>
          {confirm?.body}
          <div className="dialog-actions">
            <AlertDialog.Cancel>
              <Button variant="surface" color="gray">
                {confirm?.cancelLabel || "取消"}
              </Button>
            </AlertDialog.Cancel>
            <Button
              color={confirm?.confirmColor}
              onClick={() => {
                confirm.action();
                setConfirm(null);
              }}
            >
              {confirm?.confirmLabel || "確認"}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Root>
      {notice && (
        <div className="toast" role="status">
          <CheckCircle size={21} />
          {notice}
          <button aria-label="關閉通知" onClick={() => setNotice("")}>
            <X size={17} />
          </button>
        </div>
      )}
    </div>
  );
}
