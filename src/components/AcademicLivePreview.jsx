import React, { useEffect, useState } from "react";
import { PreviewSizes } from "./SitePreview";
import { LocationFrame } from "./AcademicPreview";
import { editHtml, nodeAt } from "../site/page.js";
import { previewPaper } from "../site/academicPapers.js";
import { admissionText } from "../site/admissions.js";

// This projection is disposable. Only the separately validated, reviewed
// batch can reach applyAcademicUpdates or the editor's undo history.
function projectPage(pages, model, slot) {
  const { path, lang, at, row, group } = slot;
  const original = pages.find((page) => page.path === path)?.html;
  if (!original) throw new Error("無法顯示這個頁面。");
  let html = original;
  if (model.fields) {
    if (group) html = previewPaper(original, group, row, model.fields);
    else
      html = editHtml(original, (doc) => {
        for (const location of model.slots) {
          if (location.path !== path || !location.plain) continue;
          const el = nodeAt(doc.body, location.at || location.attach);
          if (el && !el.children.length) el.textContent = admissionText(model.fields, lang);
        }
      });
  }
  return {
    update: { path, after: html },
    change: { target: { at: at || slot.attach, row: group && model.fields ? (row?.index ?? 0) : row?.index } },
  };
}

export default function AcademicLivePreview({ pages, model, p, panel, device, setDevice }) {
  const [selection, choose] = useState(null);
  const slots = model?.slots || [];
  const preferred =
    slots.find((s) => s.path === p.current && s.label === "招生說明") || slots.find((s) => s.path === p.current) || slots[0];
  const current = slots.includes(selection) ? selection : preferred;
  // Editing a translation brings the matching page into view. Never guess
  // the location of a second occurrence on a different custom site.
  useEffect(() => {
    const lang = model?.focus?.lang;
    if (!lang || !current || current.lang === lang) return;
    const counterpart = slots.find(
      (s) => s.lang === lang && s.path.replace(/^en\//, "") === current.path.replace(/^en\//, "") && s.label === current.label,
    );
    choose(counterpart || slots.find((s) => s.lang === lang) || current);
  }, [model?.focus]);

  const [frame, setFrame] = useState(null);
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => {
      try {
        setFrame({ slot: current, entry: projectPage(pages, model, current) });
      } catch (error) {
        setFrame({ slot: current, error: error.message });
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [pages, model, current]);

  const view = device === "both" ? "auto" : device;
  const source = p.previewSource;
  const ready = current && frame?.slot === current;
  return (
    <section className="editor-canvas ac-canvas" aria-label="學術資料即時預覽">
      <div className="canvas-toolbar">
        <span>
          <span className="status-dot" />
          即時預覽
        </span>
        {current && (
          <select aria-label="即時預覽位置" value={slots.indexOf(current)} onChange={(e) => choose(slots[Number(e.target.value)])}>
            {slots.map((slot, i) => (
              <option key={i} value={i}>
                {p.labelOf(slot.path)} · {slot.lang === "en" ? "英文" : "中文"} · {slot.label} · {i + 1}/{slots.length}
              </option>
            ))}
          </select>
        )}
        <div className="device-picker">
          <PreviewSizes view={view} setDevice={setDevice} />
        </div>
        <button type="button" className="text-link ac-jump" onClick={() => panel.current?.scrollIntoView({ block: "start" })}>
          回到欄位
        </button>
      </div>
      {ready && frame.entry ? (
        <LocationFrame live entry={frame.entry} version="after" phone={view === "mobile"} adaptive={view === "auto"} source={source} cache={p.cache} />
      ) : (
        <p className="ac-empty" role="status">
          {ready ? frame.error : current || !pages ? "正在載入預覽…" : "選擇要核對的段落或論文，即可在這裡預覽。"}
        </p>
      )}
      <p className="canvas-caption">
        {model?.fields ? "這是套用前的預覽。核對變更並確認後，才會寫入草稿。" : "這裡顯示編輯中的網站草稿。"}
      </p>
    </section>
  );
}
