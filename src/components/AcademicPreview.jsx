import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@radix-ui/themes";
import { ArrowLeft, Crosshair, Desktop, DeviceMobile } from "@phosphor-icons/react";
import { buildPreview, createPreviewCache, previewImageUrl } from "../site/preview.js";
import { resolveFrom } from "../site/source.js";
import { pageLabel } from "../site/labels.js";
import { useBox, fit, PHONE_WIDTH, DESKTOP_WIDTH } from "./SitePreview";

export function LocationFrame({ entry, version, phone, source, cache, live = false, adaptive = false }) {
  const { update, change } = entry;
  const frame = useRef(null);
  const wrap = useRef(null);
  const box = useBox(wrap);
  const [result, setResult] = useState(null);
  const [hidden, setHidden] = useState(false);
  const visibleVersion = version === "before" && !change.before ? "新增前的清單位置" : "綠框標示核對位置";
  const locate = () => frame.current?.contentWindow?.postMessage({ source: "labsite-host", type: "review-focus" }, "*");
  useEffect(() => {
    let active = true;
    buildPreview({ html: update[version], pagePath: update.path, source, cache, reviewTarget: change.target })
      .then((out) => {
        if (active) setResult(out);
      })
      .catch((e) => {
        if (active) setResult({ error: e.message });
      });
    return () => {
      active = false;
    };
  }, [source, cache, update, change, version]);

  useEffect(() => {
    const receive = async (event) => {
      const win = frame.current?.contentWindow;
      const m = event.data;
      if (!win || event.source !== win || m?.source !== "labsite") return;
      if (m.type === "review-position") setHidden(!m.visible);
      if (m.type === "image" && typeof m.src === "string") {
        const path = resolveFrom(update.path, m.src);
        if (!path || !/\.(png|jpe?g|webp|gif|svg|avif|ico)$/i.test(path)) return;
        const url = await previewImageUrl(source, cache, path);
        if (url && win === frame.current?.contentWindow)
          win.postMessage({ source: "labsite-host", type: "image", src: m.src, url }, "*");
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [source, cache, update.path]);

  const width = phone ? PHONE_WIDTH : DESKTOP_WIDTH;
  return (
    <>
      <div className="ac-viewport">
        <div className={phone ? "ac-screen phone" : "ac-screen"} ref={wrap}>
          {result?.srcdoc ? (
            <iframe
              ref={frame}
              title={live ? "學術資料即時預覽" : "訪客頁面預覽"}
              srcDoc={result.srcdoc}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              style={adaptive ? {width: "100%", height: "100%"} : fit(box, width)}
            />
          ) : (
            <p role="status">{result?.error || "正在載入訪客頁面…"}</p>
          )}
        </div>
      </div>
      <div className="ac-view-caption">
        <span>
          {adaptive ? "自適應" : width + " px"} · {visibleVersion}
        </span>
        <button type="button" className="text-link" disabled={!result?.srcdoc} onClick={locate}>
          <Crosshair size={16} />
          重新定位
        </button>
      </div>
      {hidden && (
        <p className="ac-notice" role="status">
          這個尺寸下找不到可見的目標段落，請檢查版型。
        </p>
      )}
      {result?.missing?.length > 0 && (
        <p className="ac-notice" role="status">
          有 {result.missing.length} 個網站檔案未載入，呈現可能不完整。
        </p>
      )}
    </>
  );
}

export default function AcademicPreview({ updates, p, onBack }) {
  const locations = useMemo(() => updates.flatMap((update) => update.changes.map((change) => ({ update, change }))), [updates]);
  const [index, setIndex] = useState(0);
  const [version, setVersion] = useState("after");
  const [phone, setPhone] = useState(true);
  const entry = locations[index];
  const path = entry.update.path;
  const en = path.startsWith("en/");
  const other = en ? path.slice(3) : "en/" + path;
  // Repeated labels on custom pages do not establish a translation. Leave
  // those locations in the picker without guessing which pair to jump to.
  const counterparts = (page) =>
    locations.filter(
      (x) =>
        x.update.path === page &&
        (entry.change.target.row != null ? x.change.target.row != null : x.change.label === entry.change.label),
    );
  const paired = counterparts(other);
  const otherIndex = paired.length === 1 && counterparts(path).length === 1 ? locations.indexOf(paired[0]) : -1;
  const source = p.previewSource || p.project.source;
  const cache = useMemo(() => p.cache || createPreviewCache(), [p.cache, source]);
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest('[role="dialog"]')?.scrollTo(0, 0);
  }, []);
  return (
    <div className="ac-visual">
      <div className="ac-view-heading">
        <h3 tabIndex={-1} ref={heading}>
          訪客預覽
        </h3>
        <Button variant="surface" onClick={onBack}>
          <ArrowLeft />
          返回核對
        </Button>
      </div>
      <div className="ac-view-page">
        <select aria-label="預覽位置" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
          {locations.map(({ update, change }, i) => (
            <option key={i} value={i}>
              {i + 1} / {locations.length}　{pageLabel(update.path)} · {update.path.startsWith("en/") ? "英文" : "中文"} ·{" "}
              {change.label}　{update.path}
            </option>
          ))}
        </select>
        {otherIndex >= 0 && (
          <Button variant="soft" onClick={() => setIndex(otherIndex)}>
            切換{en ? "中文" : "英文"}
          </Button>
        )}
      </div>
      <div className="ac-view-controls">
        <div className="ac-toggle" role="group" aria-label="預覽版本">
          <button aria-pressed={version === "before"} onClick={() => setVersion("before")}>
            修改前
          </button>
          <button aria-pressed={version === "after"} onClick={() => setVersion("after")}>
            修改後
          </button>
        </div>
        <div className="ac-toggle" role="group" aria-label="預覽裝置">
          <button aria-pressed={phone} onClick={() => setPhone(true)}>
            <DeviceMobile size={17} />
            手機
          </button>
          <button aria-pressed={!phone} onClick={() => setPhone(false)}>
            <Desktop size={17} />
            電腦
          </button>
        </div>
      </div>
      <LocationFrame key={index + version + phone} entry={entry} version={version} phone={phone} source={source} cache={cache} />
      <p className="ac-help">這是套用前的模擬畫面，已停用外部服務和連結。返回核對後才能套用到草稿。</p>
    </div>
  );
}
