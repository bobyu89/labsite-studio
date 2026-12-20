import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, Theme } from "@radix-ui/themes";
import { ArrowCounterClockwise, Eye, RocketLaunch } from "@phosphor-icons/react";
import "@radix-ui/themes/styles.css";
import "../../src/styles.css";
import CloudShell from "../../src/views/CloudShell.jsx";
import { useProject } from "../../src/hooks/useProject.js";
import SitePreview from "../../src/components/SitePreview.jsx";
import { applyUiSize } from "../../src/components/UiSize.jsx";
import { AcademicSummary } from "../../src/components/PublishSummary.jsx";
import { Modal } from "../../src/components/ui.jsx";
import { admissionIndex } from "../../src/site/admissions.js";
import { academicRelease } from "../../src/site/academicRelease.js";
import { createPreviewCache } from "../../src/site/preview.js";
import { pageLabel } from "../../src/site/labels.js";
import { isPagePath } from "../../src/site/source.js";
import { intakeSummary, intakeIdentity, intakeReminder } from "../../src/site/intakeReview.js";
import { useTaipeiDate } from "../../src/hooks/useIntakeReview.js";
import { example, exampleSource, changesBetween, pagesOf } from "./example.js";
import "./trial.css";

function Visitors({ live, previous, current, onRevert, onClose }) {
  const source = useMemo(() => exampleSource(live.files), [live]);
  const paths = useMemo(() => pagesOf(live.files).map((page) => page.path), [live]);
  const [path, setPath] = useState(paths.includes(current) ? current : paths[0]);
  const [device, setDevice] = useState("auto");
  const [cache] = useState(createPreviewCache);
  const scrolls = useRef({});
  return (
    <Modal
      wide
      open
      title="看網站"
      description={"訪客版 · 試用第" + live.version + "版。這裡只顯示已模擬發布的內容。"}
      onClose={onClose}
    >
      <div className="trial-pages">
        <select aria-label="訪客版頁面" value={path} onChange={(e) => setPath(e.target.value)}>
          {paths.map((file) => (
            <option key={file} value={file}>
              {pageLabel(file)} · {file.startsWith("en/") ? "English" : "中文"}
            </option>
          ))}
        </select>
        {previous && (
          <Button variant="surface" color="gray" onClick={onRevert}>
            <ArrowCounterClockwise size={16} />
            回到上一版
          </Button>
        )}
      </div>
      <div className="trial-visitor">
        <SitePreview
          html={live.files.get(path)}
          pagePath={path}
          source={source}
          cache={cache}
          scrolls={scrolls.current}
          pages={paths}
          onNavigate={setPath}
          device={device}
          setDevice={setDevice}
        />
      </div>
    </Modal>
  );
}

function Editor({ initial, restart }) {
  const [notice, notify] = useState("");
  const [saved, setSaved] = useState(initial);
  const [source] = useState(() => exampleSource(initial, setSaved));
  const p = useProject(notify, source);
  const [device, setDevice] = useState(() => (window.innerWidth >= 1500 ? "both" : "auto"));
  const [dialog, show] = useState("");
  const [live, publish] = useState({ files: initial, version: 1 });
  const [previous, remember] = useState(null);
  const sequence = useRef(1);
  const [record, setRecord] = useState(null);
  const [simulation, simulate] = useState("");
  const today = useTaipeiDate();
  const day = simulation || today;
  const pending = useMemo(() => changesBetween(live.files, saved), [saved, live]);
  const publicCopy = useMemo(() => intakeSummary(admissionIndex(pagesOf(live.files), day)), [live, day]);
  const identity = intakeIdentity(publicCopy);
  const review = record && { ...record, matches: record.identity === identity };
  const published = "試用第" + live.version + "版";
  const intake = {
    today: day,
    demo: true,
    notice: intakeReminder(publicCopy, review, day),
    data: { published, live: publicCopy, review },
    async save({ source, nextDate }) {
      setRecord({ at: Date.parse(day + "T12:00:00+08:00"), by: "示範老師", published, identity, source, nextDate });
    },
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!p.project || !p.html)
    return (
      <main className="trial-opening" role="status">
        {p.error || "正在開啟知行研究室…"}
      </main>
    );
  const close = () => show("");
  const open = (name) => {
    notify("");
    show(name);
  };
  const changed = !!(p.anyDirty || live.version > 1 || previous || pending.length || record);
  const canPublish = !p.busy && !p.anyDirty && pending.length > 0;
  const checkPublish = () => {
    if (canPublish) open("publish");
    else notify(p.anyDirty ? "請先保存這次的修改。" : "草稿和訪客版的內容相同。");
  };
  const trial = {
    site: { id: "offline", published, unpublished: !!pending.length },
    intake,
    options: () => open("options"),
    publish: checkPublish,
    status: "離線試用的修改只會保留在這個分頁，重新整理就會重設。",
    header: (
      <>
        <span className="trial-label">{simulation ? "模擬日期 " + day : "離線試用"}</span>
        <Button variant="surface" color="gray" size="2" onClick={() => open("options")}>
          試用選項
        </Button>
      </>
    ),
    actions: (
      <>
        <Button variant="surface" color="gray" className="studio-visit" onClick={() => open("visitor")} title="查看已模擬發布的訪客版">
          <Eye size={18} />
          看網站
        </Button>
        <Button
          color="orange"
          className="publish-button"
          onClick={checkPublish}
          disabled={!canPublish}
          title={p.anyDirty ? "請先保存草稿" : pending.length ? "只更新本分頁的訪客版" : "沒有需要發布的修改"}
        >
          <RocketLaunch size={18} />
          模擬發布
        </Button>
      </>
    ),
  };
  return (
    <>
      <CloudShell p={p} notice={notice} setNotice={notify} device={device} setDevice={setDevice} trial={trial} />
      {dialog === "options" && (
        <Modal
          open
          title="離線試用"
          description="使用內建範例，不會登入或更動正式網站。草稿、訪客版與核對紀錄只存在這個分頁，重新整理就會清除。"
          onClose={close}
        >
          <div className="trial-options">
            <p>點預覽中的文字就能修改，右側會顯示對應欄位。手機上按「改欄位」或「看預覽」切換。從網站結構的「資料」開啟「學術資料中心」，可以核對招生和論文。</p>
            <p>按「保存」留下草稿，再按「模擬發布」更新「看網站」中的訪客版。</p>
            {simulation && (
              <Button
                variant="surface"
                onClick={() => {
                  simulate("");
                  close();
                }}
              >
                回到今天
              </Button>
            )}
            {review?.matches && review.nextDate > day && (
              <Button
                variant="surface"
                onClick={() => {
                  simulate(review.nextDate);
                  close();
                }}
              >
                模擬到核對日
              </Button>
            )}
            <Button variant="surface" onClick={() => (changed ? open("expired") : restart(true))}>
              載入已截止的招生範例
            </Button>
            <Button variant="surface" onClick={() => (changed ? open("reset") : restart(false))}>
              重設試用
            </Button>
          </div>
        </Modal>
      )}
      {(dialog === "reset" || dialog === "expired") && (
        <Modal
          open
          title={dialog === "expired" ? "載入已截止的招生範例？" : "重設試用？"}
          description="目前分頁的修改、模擬發布版本和核對紀錄都會清除。"
          onClose={close}
        >
          <div className="dialog-actions">
            <Button variant="surface" onClick={close}>
              取消
            </Button>
            <Button color="red" onClick={() => restart(dialog === "expired")}>
              清除並載入範例
            </Button>
          </div>
        </Modal>
      )}
      {dialog === "publish" && (
        <Modal open title="模擬發布" description="確認後只會更新這個分頁的訪客版。正式網站不受影響。" onClose={close}>
          <AcademicSummary changes={academicRelease(pending.filter((item) => isPagePath(item.path)))} />
          <p>本次會更新 {pending.length} 個檔案。</p>
          <ul className="trial-changes">
            {pending.map(({ path, before, after }) => (
              <li key={path}>
                {after == null ? "刪除" : before == null ? "新增" : "修改"} {isPagePath(path) ? pageLabel(path) + " · " : ""}
                {path}
              </li>
            ))}
          </ul>
          <div className="dialog-actions">
            <Button variant="surface" onClick={close}>
              先不要
            </Button>
            <Button
              color="orange"
              disabled={!canPublish}
              onClick={() => {
                remember(live);
                publish({ files: saved, version: ++sequence.current });
                open("visitor");
              }}
            >
              確認模擬發布
            </Button>
          </div>
        </Modal>
      )}
      {dialog === "visitor" && (
        <Visitors
          key={live.version}
          live={live}
          previous={previous}
          current={p.current}
          onClose={close}
          onRevert={() => {
            publish(previous);
            remember(null);
          }}
        />
      )}
    </>
  );
}

function Demo() {
  const [sample, setSample] = useState({ key: 0, files: example() });
  return (
    <Editor
      key={sample.key}
      initial={sample.files}
      restart={(expired) => setSample({ key: sample.key + 1, files: example(expired) })}
    />
  );
}

applyUiSize();
createRoot(document.getElementById("root")).render(
  <Theme accentColor="gray" grayColor="gray" radius="medium" appearance="light">
    <Demo />
  </Theme>,
);
