// 設計展示廊: the template library shown as a showroom. Every design (a 學術
// 風格包: layout + colours + fonts) is a large live preview of the real
// template, not a screenshot; pointing at a card scrolls its page. Picking one
// shows it full size, page by page, on a computer or a phone, and starts a
// new site from it: with the AI 精靈, or (admins) straight away with the
// template's example text.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@radix-ui/themes";
import { X, ArrowLeft, Desktop, DeviceMobile, Sparkle, ArrowRight } from "@phosphor-icons/react";
import { STYLE_PACKS } from "../site/stylePacks.js";
import { GALLERY_PAGES, designPreview, designWizard } from "../site/gallery.js";

const DESKTOP = 1280;
const PHONE = 390;
const SWATCHES = ["--zone-research", "--zone-team", "--zone-publications", "--zone-join", "--mark"];

function useBox(ref) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

// A card's picture: the page at a computer's width, scaled down to the card.
function Shot({ html, tag, title }) {
  const wrap = useRef();
  const box = useBox(wrap);
  const [pageH, setPageH] = useState(1600);
  useEffect(() => {
    const on = (e) => {
      if (e.data?.labsiteShot === tag && Number.isFinite(e.data.h)) setPageH(Math.max(600, Math.min(5000, Math.round(e.data.h))));
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [tag]);
  const scale = box.w ? box.w / DESKTOP : 0.25;
  const shift = Math.max(0, pageH * scale - box.h);
  return (
    <div className="gallery-shot" ref={wrap}>
      <div className="gallery-roll" style={{ "--shift": `-${shift}px`, "--roll": `${Math.max(2, Math.round(shift / 70))}s` }}>
        {html && <iframe title={title} sandbox="allow-scripts" srcDoc={html} loading="lazy" tabIndex={-1} aria-hidden="true" style={{ width: DESKTOP, height: pageH, transform: `scale(${scale})` }} />}
      </div>
    </div>
  );
}

// The chosen design, full size: the visitor can scroll it.
function Stage({ html, device, title }) {
  const wrap = useRef();
  const box = useBox(wrap);
  const width = device === "phone" ? PHONE : DESKTOP;
  const scale = box.w ? Math.min(1, box.w / width) : 0.5;
  return (
    <div className={"gallery-stage" + (device === "phone" ? " phone" : "")} ref={wrap}>
      {html && box.w > 0 && <iframe title={title} sandbox="allow-scripts" srcDoc={html} style={{ width: box.w / scale, height: box.h / scale, transform: `scale(${scale})` }} />}
    </div>
  );
}

const slugOk = (s) => /^[a-z0-9][a-z0-9-]{1,40}$/.test(s);

// needPassword: a teacher who came by invitation link and has not set a password yet;
// they set one first (onSetPassword), as on the welcome screen, or the link is their only way in.
export default function DesignGallery({ p, open, onClose, onStart, canWizard, canQuick, needPassword = false, onSetPassword }) {
  const [bundle, setBundle] = useState(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState("index.html");
  const [skin, setSkin] = useState("");
  const [picked, setPicked] = useState(null);
  // On a phone the phone view is the one that shows what visitors will see.
  const [device, setDevice] = useState(() => (typeof matchMedia === "function" && matchMedia("(max-width: 700px)").matches ? "phone" : "desktop"));
  const [form, setForm] = useState({ slug: "", name: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dialog = useRef();

  useEffect(() => {
    if (!open || bundle) return;
    fetch("/templates/basic.json")
      .then((r) => r.json())
      .then(setBundle)
      .catch(() => setFailed(true));
  }, [open, bundle]);
  // A native modal dialog: the browser keeps focus inside, makes the page behind
  // inert and handles Esc. Esc goes back to the list first, then closes.
  useEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    if (!el.open) el.showModal();
    return () => el.open && el.close();
  }, [open]);
  useEffect(() => {
    const el = dialog.current;
    if (!open || !el) return;
    const cancel = (e) => {
      e.preventDefault();
      if (picked) setPicked(null);
      else onClose();
    };
    // If the browser closes it anyway (a second Esc without a click between), follow.
    const closed = () => onClose();
    el.addEventListener("cancel", cancel);
    el.addEventListener("close", closed);
    return () => {
      el.removeEventListener("cancel", cancel);
      el.removeEventListener("close", closed);
    };
  }, [open, picked, onClose]);

  const skins = bundle?.skins || [];
  const skinName = (id) => skins.find((s) => s.id === id)?.name || id;
  const shown = STYLE_PACKS.filter((x) => !skin || x.skin === skin);
  const cards = useMemo(() => (bundle ? Object.fromEntries(STYLE_PACKS.map((x) => [x.id, designPreview(bundle, x, page, x.id + ":" + page)])) : {}), [bundle, page]);
  const pack = picked ? STYLE_PACKS.find((x) => x.id === picked) : null;
  const stage = useMemo(() => (bundle && pack ? designPreview(bundle, pack, page) : null), [bundle, pack, page]);

  if (!open) return null;

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await p.cloudCalls.importSite({ template: "basic", skin: pack.skin, slug: form.slug.trim(), name: form.name.trim(), wizard: designWizard(pack) });
      await p.refreshCloud();
      setForm({ slug: "", name: "" });
      setPicked(null);
      onClose();
      p.notify?.(`已用「${pack.name}」建立「${r.site.name}」，內容是範例文字，改好後按「發布」。`);
      p.openCloud(r.site);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pageTabs = (
    <div className="gallery-tabs" role="group" aria-label="預覽哪一頁">
      {GALLERY_PAGES.map(([path, label]) => (
        <button key={path} type="button" className={page === path ? "on" : ""} aria-pressed={page === path} onClick={() => setPage(path)}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <dialog className="gallery" ref={dialog} aria-labelledby="gallery-title">
      <header className="gallery-head">
        {pack ? (
          <button type="button" className="gallery-back" onClick={() => setPicked(null)}>
            <ArrowLeft size={18} /> 全部設計
          </button>
        ) : (
          <div>
            <h2 id="gallery-title">設計展示廊</h2>
            <p>{STYLE_PACKS.length} 套給護理與健康研究室的設計。滑鼠移到卡片上看整頁；哪一套像你的研究室，就從它開始。</p>
          </div>
        )}
        {pack && (
          <h2 id="gallery-title" className="gallery-name">
            {pack.name} <span lang="en">{pack.en}</span>
          </h2>
        )}
        <button type="button" className="gallery-close" autoFocus onClick={onClose} aria-label="關閉展示廊">
          <X size={20} />
        </button>
      </header>

      {failed && <p className="gallery-note">設計讀不到，請重新整理頁面再試。</p>}

      {!pack && !failed && (
        <div className="gallery-scroll">
          <div className="gallery-bar">
            {pageTabs}
            <div className="gallery-chips" role="group" aria-label="依版型篩選">
              <button type="button" className={!skin ? "on" : ""} aria-pressed={!skin} onClick={() => setSkin("")}>
                全部
              </button>
              {skins
                .filter((s) => STYLE_PACKS.some((x) => x.skin === s.id))
                .map((s) => (
                  <button key={s.id} type="button" className={skin === s.id ? "on" : ""} aria-pressed={skin === s.id} onClick={() => setSkin(s.id)} title={s.description}>
                    {s.name}版型
                  </button>
                ))}
            </div>
          </div>
          <ul className="gallery-grid">
            {shown.map((x) => (
              <li key={x.id}>
                <button type="button" className="gallery-card" onClick={() => setPicked(x.id)} aria-label={`${x.name}：${x.tagline}`}>
                  <Shot html={cards[x.id]} tag={x.id + ":" + page} title={x.name + " 的預覽"} />
                  <span className="gallery-meta">
                    <strong>{x.name}</strong>
                    <span>{x.fits.split("、").slice(0, 2).join("・")}</span>
                    <span className="gallery-dots" aria-hidden="true">
                      {SWATCHES.map((k) => (
                        <i key={k} style={{ background: x.vars[k] }} />
                      ))}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!bundle && <p className="gallery-note">正在準備預覽…</p>}
        </div>
      )}

      {pack && (
        <div className="gallery-detail">
          <div className="gallery-view">
            <div className="gallery-bar">
              {pageTabs}
              <div className="gallery-tabs" role="group" aria-label="用什麼裝置看">
                <button type="button" className={device === "desktop" ? "on" : ""} aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")}>
                  <Desktop size={16} /> 電腦
                </button>
                <button type="button" className={device === "phone" ? "on" : ""} aria-pressed={device === "phone"} onClick={() => setDevice("phone")}>
                  <DeviceMobile size={16} /> 手機
                </button>
              </div>
            </div>
            <Stage html={stage} device={device} title={pack.name + " 的" + (GALLERY_PAGES.find(([x]) => x === page)?.[1] || "") + "預覽"} />
          </div>
          <aside className="gallery-info">
            <p className="gallery-tagline">{pack.tagline}</p>
            <dl>
              <dt>適合</dt>
              <dd>{pack.fits}</dd>
              <dt>感覺</dt>
              <dd>{pack.words.join("、")}</dd>
              <dt>版型</dt>
              <dd>{skinName(pack.skin)}</dd>
              <dt>文字語氣</dt>
              <dd>{pack.tone}</dd>
              <dt>這套會避開</dt>
              <dd>{pack.avoid}</dd>
              <dt>顏色</dt>
              <dd className="gallery-dots big">
                {SWATCHES.map((k) => (
                  <i key={k} style={{ background: pack.vars[k] }} title={pack.vars[k]} />
                ))}
              </dd>
            </dl>
            <p className="gallery-small">預覽裡是範例文字和範例研究室。顏色、字體、每一頁的內容，建立後都還能改。</p>
            {canWizard && needPassword && (
              <>
                <p className="gallery-small gallery-gate">開始之前請先設定密碼。之後換電腦或用手機，就用你的 Email 和這組密碼登入；邀請連結只能用一次。</p>
                <button type="button" className="gallery-start" onClick={onSetPassword}>
                  先設定密碼
                </button>
              </>
            )}
            {canWizard && !needPassword && (
              <button type="button" className="gallery-start" onClick={() => onStart(pack.id)}>
                <Sparkle size={18} /> 用這個設計開始 <ArrowRight size={16} />
              </button>
            )}
            {canWizard && !needPassword && <p className="gallery-small">AI 精靈會問幾個關於研究室的問題，用這套設計寫好中英文初稿。</p>}
            {canQuick && (
              <details className="gallery-quick">
                <summary>不用精靈，直接建立（先放範例文字）</summary>
                <form onSubmit={create}>
                  <label>
                    <span>網站網址的名稱（英文小寫、數字、連字號）</span>
                    <input type="text" value={form.slug} placeholder="例如 wang-lab" autoCapitalize="none" spellCheck={false} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} disabled={busy} />
                  </label>
                  <label>
                    <span>研究室名稱</span>
                    <input type="text" value={form.name} placeholder="例如 王老師研究室" onChange={(e) => setForm({ ...form, name: e.target.value })} disabled={busy} />
                  </label>
                  <Button size="2" variant="surface" type="submit" disabled={busy || !slugOk(form.slug.trim()) || !form.name.trim()}>
                    {busy ? "建立中" : "建立網站"}
                  </Button>
                  {error && (
                    <span className="gallery-error" role="alert">
                      {error}
                    </span>
                  )}
                </form>
              </details>
            )}
          </aside>
        </div>
      )}
    </dialog>
  );
}
