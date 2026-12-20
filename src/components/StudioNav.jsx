import React, { useEffect, useState } from "react";
import { Eye, PencilSimpleLine, TreeStructure } from "@phosphor-icons/react";
import "./StudioNav.css";

const panes = [
  { selector: ".studio-left", label: "網站結構", Icon: TreeStructure },
  { selector: ".editor-canvas", label: "看預覽", Icon: Eye },
  { selector: ".studio-right", label: "改欄位", Icon: PencilSimpleLine },
];

export function showStudioPane(studio, selector) {
  if (!window.matchMedia("(max-width: 1100px)").matches) return;
  // Allow React to replace a panel or update the page before measuring it.
  requestAnimationFrame(() => {
    studio.current?.querySelector(selector)?.scrollIntoView({ block: "start" });
  });
}

// Keep all three panes mounted, including their selection, scroll position
// and unsubmitted fields. On small screens the links jump between them.
export default function StudioNav({ studio }) {
  const [current, setCurrent] = useState(".editor-canvas");
  useEffect(() => {
    const root = studio.current;
    if (!root) return;
    let frame;
    const read = () => {
      frame = null;
      const bar = root.querySelector(".studio-bar");
      if (!bar || !window.matchMedia("(max-width: 1100px)").matches) return;
      const top = bar.getBoundingClientRect().bottom;
      let best = 0;
      let active;
      for (const { selector } of panes) {
        // The tablet's tree is next to the preview.
        if (selector === ".studio-left" && window.matchMedia("(min-width: 768px)").matches) continue;
        const rect = root.querySelector(selector)?.getBoundingClientRect();
        if (!rect) continue;
        const visible = Math.min(innerHeight, rect.bottom) - Math.max(top, rect.top);
        if (visible > best) {
          best = visible;
          active = selector;
        }
      }
      if (active) setCurrent(active);
    };
    const update = () => { frame ??= requestAnimationFrame(read); };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(root);
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      cancelAnimationFrame(frame);
    };
  }, [studio]);
  return (
    <nav className="studio-jumps" aria-label="編輯工作區">
      {panes.map(({ selector, label, Icon }) => (
        <button
          type="button"
          key={selector}
          aria-current={current === selector ? "location" : undefined}
          onClick={() => showStudioPane(studio, selector)}
        >
          <Icon size={17} aria-hidden="true" />
          {label}
        </button>
      ))}
    </nav>
  );
}
