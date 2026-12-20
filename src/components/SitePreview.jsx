import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Desktop, DeviceMobile, ArrowsClockwise, Play, Columns, ArrowsOutLineHorizontal } from "@phosphor-icons/react";
import { IconButton } from "./ui";
import { buildPreview, previewImageUrl, previewTextChange } from "../site/preview.js";
import { resolveFrom, isPagePath } from "../site/source.js";

// 並排 shows the page at a computer's width, scaled down to fit, next to a phone.
export const DESKTOP_WIDTH = 1200;
export const PHONE_WIDTH = 390;
const SIDE_BY_SIDE = "(min-width: 1280px)";

// The size of an element's box, kept up to date.
export function useBox(ref) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}
// An iframe laid out `width` px wide and scaled to fill its box.
export const fit = (box, width) => {
  if (!box.w || !box.h) return { width, height: 600, transform: "scale(0.1)", transformOrigin: "0 0" };
  const scale = Math.min(1, box.w / width);
  return { width, height: box.h / scale, transform: `scale(${scale})`, transformOrigin: "0 0" };
};
export function PreviewSizes({ view, setDevice }) {
  return <>
    <IconButton label="自適應寬度" aria-pressed={view === "auto"} onClick={() => setDevice("auto")}>
      <ArrowsOutLineHorizontal size={19} />
    </IconButton>
    <IconButton label="電腦尺寸" aria-pressed={view === "desktop"} onClick={() => setDevice("desktop")}>
      <Desktop size={19} />
    </IconButton>
    <IconButton label="手機尺寸" aria-pressed={view === "mobile"} onClick={() => setDevice("mobile")}>
      <DeviceMobile size={19} />
    </IconButton>
  </>;
}
function useMatch(query) {
  const [on, setOn] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const m = matchMedia(query);
    const change = () => setOn(m.matches);
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, [query]);
  return on;
}

// The same page at phone width. A view to check the layout and to click:
// selecting works, typing stays in the main preview.
function PhoneView({ html, pagePath, source, cache, pages, highlightId, onSelect, onNavigate, reloads }) {
  const frame = useRef();
  const wrap = useRef();
  const box = useBox(wrap);
  const [srcdoc, setSrcdoc] = useState("");
  const scroll = useRef({});
  const latest = useRef(0);
  useEffect(() => {
    if (!html || !pagePath) return;
    const id = ++latest.current;
    // Follows a little behind the main preview, so typing there stays smooth.
    const t = setTimeout(async () => {
      const out = await buildPreview({ html, pagePath, source, cache, scrollY: scroll.current[pagePath] || 0 }).catch(() => null);
      if (out && id === latest.current) setSrcdoc(out.srcdoc);
    }, id === 1 ? 0 : 420);
    return () => clearTimeout(t);
  }, [html, pagePath, source, cache]);
  useEffect(() => {
    const onMessage = (e) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data || {};
      if (m.source !== "labsite") return;
      if (m.type === "ready") frame.current.contentWindow.postMessage({ source: "labsite-host", type: "highlight", id: highlightId, scroll: true }, "*");
      else if (m.type === "select") {
        const [s, path] = String(m.id).split("/");
        onSelect(Number(s.slice(1)), path || null, false);
      } else if (m.type === "navigate") {
        const target = resolveFrom(pagePath, m.href);
        if (target && isPagePath(target) && pages.includes(target)) onNavigate(target);
        else if (target && pages.includes(target + "/index.html")) onNavigate(target + "/index.html");
      } else if (m.type === "image" && typeof m.src === "string") {
        const path = resolveFrom(pagePath, m.src);
        const win = frame.current.contentWindow;
        if (path && /\.(png|jpe?g|webp|gif|svg|avif|ico)$/i.test(path))
          previewImageUrl(source, cache, path).then((url) => {
            if (url) win?.postMessage({ source: "labsite-host", type: "image", src: m.src, url }, "*");
          });
      } else if (m.type === "scroll") scroll.current[pagePath] = m.y;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [pagePath, pages, onSelect, onNavigate, highlightId, source, cache]);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ source: "labsite-host", type: "highlight", id: highlightId, scroll: true }, "*");
  }, [highlightId]);
  return (
    <div className="frame-phone" ref={wrap}>
      <iframe key={reloads} ref={frame} title="手機尺寸預覽" srcDoc={srcdoc} sandbox="allow-scripts" style={fit(box, PHONE_WIDTH)} />
    </div>
  );
}

// Renders the real page with its own CSS and scripts. Clicking an element in
// the preview selects the matching section and field in the inspector.
export default function SitePreview(props) {
  // Retire the previous iframe and its message source as soon as we switch
  // pages. A late click or report from it must never edit the new page.
  return <PagePreview key={props.pagePath} {...props} />;
}
function PagePreview({
  html,
  pagePath,
  source,
  cache,
  scrolls,
  pages,
  selected,
  focus,
  onSelect,
  onNavigate,
  onDropImage,
  onInline,
  onInlineBroken,
  canPlayMotion = false,
  device,
  setDevice,
  pins = [],
}) {
  const frame = useRef();
  const mainWrap = useRef();
  const mainBox = useBox(mainWrap);
  // A narrow window still uses the full column when 並排 no longer fits.
  const roomy = useMatch(SIDE_BY_SIDE);
  const view = device === "both" && !roomy ? "auto" : device;
  const width = view === "mobile" ? PHONE_WIDTH : DESKTOP_WIDTH;
  const [srcdoc, setSrcdoc] = useState("");
  const [reloads, setReloads] = useState(0);
  const [missing, setMissing] = useState([]);
  const [stale, setStale] = useState(false);
  const latest = useRef(0);
  // 播放動畫: rebuild once with the site's entrance animations switched on.
  const [motionTick, setMotionTick] = useState(0);
  const playedTick = useRef(0);
  // Text typed in the preview is already on screen: the page change it causes
  // must not rebuild the preview (that would drop the cursor).
  const session = useRef(null);
  const typed = useRef(false);
  const inlineChanged = useRef(false);
  const built = useRef({});
  const [rebuild, setRebuild] = useState(0);
  const inline = !!onInline;
  const title = source.visitor ? "訪客版網站" : "真實網站預覽";
  useEffect(() => {
    if (!html || !pagePath) return;
    const b = built.current;
    const sameDocument = b.pagePath === pagePath && b.source === source && b.motionTick === motionTick && b.rebuild === rebuild && b.inline === inline;
    const patch = !typed.current && inline && sameDocument && b.ready && previewTextChange(b.html, html, selected, focus);
    if (sameDocument && (typed.current || patch)) {
      if (patch) frame.current?.contentWindow?.postMessage({ source: "labsite-host", type: "text", ...patch }, "*");
      b.html = html;
      typed.current = false;
      inlineChanged.current = true;
      // A slower build from an earlier change must not steal the caret.
      latest.current++;
      setStale(false);
      return;
    }
    typed.current = false;
    const forceReload = b.rebuild !== undefined && b.rebuild !== rebuild;
    built.current = { pagePath, source, motionTick, rebuild, inline };
    setStale(true);
    const id = ++latest.current;
    const playMotion = motionTick !== playedTick.current;
    playedTick.current = motionTick;
    const t = setTimeout(async () => {
      try {
        const out = await buildPreview({
          html,
          pagePath,
          source,
          cache,
          scrollY: scrolls[pagePath] || 0,
          playMotion,
          inline,
        });
        if (id !== latest.current) return;
        // Inline edits mutate the iframe document, not its srcdoc attribute.
        // Undoing to the last rendered HTML would otherwise be a React no-op.
        if ((forceReload || inlineChanged.current) && frame.current?.srcdoc === out.srcdoc) setReloads(n => n + 1);
        built.current.html = html;
        inlineChanged.current = false;
        setSrcdoc(out.srcdoc);
        setMissing(out.missing);
      } finally {
        if (id === latest.current) setStale(false);
      }
    }, b.pagePath && !forceReload && !playMotion ? 220 : 0);
    return () => clearTimeout(t);
  }, [html, pagePath, source, cache, scrolls, motionTick, rebuild, inline]);

  // 標註: numbered pins on the blocks the teacher has annotated for the assistant.
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const pinKey = (pins || []).map((x) => x.id + ":" + x.n).join(",");
  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ source: "labsite-host", type: "pins", pins: pinsRef.current }, "*");
  }, [pinKey]);
  const highlightId =
    selected === null || selected === undefined
      ? null
      : focus
        ? "s" + selected + "/" + focus
        : "s" + selected;
  useEffect(() => {
    const onMessage = (e) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data || {};
      if (m.source !== "labsite") return;
      if (m.type === "ready") {
        built.current.ready = true;
        session.current = null;
        frame.current.contentWindow.postMessage(
          { source: "labsite-host", type: "highlight", id: highlightId, scroll: !!selected || !!focus },
          "*",
        );
        frame.current.contentWindow.postMessage({ source: "labsite-host", type: "pins", pins: pinsRef.current }, "*");
      } else if (m.type === "select") {
        const [s, path] = String(m.id).split("/");
        onSelect(Number(s.slice(1)), path || null, !!m.typing);
      } else if (m.type === "navigate") {
        const target = resolveFrom(pagePath, m.href);
        if (target && isPagePath(target) && pages.includes(target)) onNavigate(target);
        else if (target && pages.includes(target + "/index.html")) onNavigate(target + "/index.html");
      } else if (m.type === "text-mismatch" && inline) {
        setRebuild((n) => n + 1);
      } else if (m.type === "inline" && onInline && Array.isArray(m.changes)) {
        const [s, path] = String(m.id).split("/");
        if (!path) return;
        session.current ??= Symbol();
        // Each report describes a change relative to the preceding report.
        // Commit it before the next message or a toolbar click reads the draft.
        flushSync(() => {
          const changed = onInline({
            session: session.current, index: Number(s.slice(1)),
            elementPath: path.split(".").map(Number), changes: m.changes,
          });
          if (changed) typed.current = true;
        });
      } else if ((m.type === "inline-end" || m.type === "inline-broken") && onInline) {
        const broken = m.type === "inline-broken";
        const cancel = broken || m.cancel === true;
        if (session.current) {
          flushSync(() => {
            if (onInline({ session: session.current, end: true, cancel }) && !broken) typed.current = true;
          });
          session.current = null;
        }
        if (broken) {
          onInlineBroken?.(m.empty === true);
          setRebuild((n) => n + 1);
        }
      } else if (m.type === "drop" && onDropImage && m.file) {
        const [s, path] = String(m.id).split("/");
        if (path) onDropImage(Number(s.slice(1)), path.split(".").map(Number), m.file);
      } else if (m.type === "image" && typeof m.src === "string") {
        // An image the site's script added (e.g. album photos): send its data.
        const path = resolveFrom(pagePath, m.src);
        const win = frame.current.contentWindow;
        if (path && /\.(png|jpe?g|webp|gif|svg|avif|ico)$/i.test(path))
          previewImageUrl(source, cache, path).then((url) => {
            if (url) win?.postMessage({ source: "labsite-host", type: "image", src: m.src, url }, "*");
          });
      } else if (m.type === "scroll") {
        scrolls[pagePath] = m.y;
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [pagePath, pages, onSelect, onNavigate, onDropImage, onInline, onInlineBroken, scrolls, highlightId, source, cache]);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      { source: "labsite-host", type: "highlight", id: highlightId, scroll: true },
      "*",
    );
  }, [highlightId]);

  return (
    <section className="editor-canvas">
      <div className="canvas-toolbar">
        <span>
          <span className={"status-dot" + (stale ? " pending" : "")} />
          {stale ? "更新預覽中…" : title}
          <span className="canvas-path">{pagePath}</span>
        </span>
        <div className="device-picker">
          {roomy && (
            <IconButton label="電腦和手機並排" aria-pressed={view === "both"} onClick={() => setDevice("both")}>
              <Columns size={19} />
            </IconButton>
          )}
          <PreviewSizes view={view} setDevice={setDevice} />
          {canPlayMotion && (
            <IconButton label="播放動畫（從頁面頂端開始）" onClick={() => setMotionTick((n) => n + 1)}>
              <Play size={17} />
            </IconButton>
          )}
          <IconButton
            label="重新載入預覽"
            onClick={() => setRebuild((n) => n + 1)}
          >
            <ArrowsClockwise size={18} />
          </IconButton>
        </div>
        <span className="canvas-dimension">{view === "both" ? "電腦 ＋ 手機" : view === "auto" ? "自適應" : width + " px"}</span>
      </div>
      <div className={"canvas-frame " + view}>
        {/* No allow-same-origin: the site's own scripts run in an isolated
            origin, so they cannot read the editor's storage or call the
            LabSite API with the signed-in user's session. */}
        <div className="frame-main" ref={mainWrap}>
          <iframe
            key={reloads}
            ref={frame}
            title={title}
            srcDoc={srcdoc}
            sandbox="allow-scripts"
            style={view === "auto" ? undefined : fit(mainBox, width)}
          />
        </div>
        {view === "both" && (
          <PhoneView
            html={html}
            pagePath={pagePath}
            source={source}
            cache={cache}
            pages={pages}
            highlightId={highlightId}
            onSelect={onSelect}
            onNavigate={onNavigate}
            reloads={reloads}
          />
        )}
      </div>
      <p className="canvas-caption">
        {source.visitor ? "點網站選單可瀏覽其他頁面。" : <>
          {inline ? "直接點預覽中的文字就能打字（Enter 完成、Esc 取消）。" : "點預覽中的文字或圖片就會跳到它的編輯欄位。"}
          {source.offline ? "試用內容只保留在這個分頁，重新整理就會重設。" : "預覽會執行網站自己的腳本，最新消息與照片來自線上來源。"}
        </>}
        {missing.length > 0 && <> 找不到：{missing.join("、")}</>}
      </p>
    </section>
  );
}
