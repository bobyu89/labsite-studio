// Version history for a cloud site: every save, who made it, which files it
// touched, which one the public site shows — and "restore this version".
import React, { useEffect, useState } from "react";
import { Button, Badge } from "@radix-ui/themes";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import ArchiveCheck from "./ArchiveCheck";
import DiffView from "./DiffView";

const fmt = (t) => new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short" }).format(t);
const KIND = { added: "新增", modified: "修改", deleted: "刪除" };

export default function CloudHistory({ p, setConfirm }) {
  const site = p.cloudSite;
  const [state, setState] = useState({ loading: true, commits: [], error: null });
  const [open, setOpen] = useState(null); // the version whose changes are shown
  useEffect(() => {
    if (!site) return;
    let alive = true;
    setState((s) => ({ ...s, loading: true }));
    p.cloudCalls
      .history(site.id, 100)
      .then((d) => alive && setState({ loading: false, commits: d.commits, error: null }))
      .catch((e) => alive && setState({ loading: false, commits: [], error: e.message }));
    return () => {
      alive = false;
    };
  }, [site?.id, site?.draft, site?.published]);
  if (!site) return null;
  async function restore(c) {
    if (p.anyDirty) {
      if (await p.saveAll()) p.notify("已先保存目前的修改。請再選一次要還原的版本。");
      return;
    }
    setConfirm({
      title: "還原成這一版？",
      description: `將「${c.message}」（${fmt(c.at)}）另存為新草稿。所有版本仍會保留。確認預覽並按「發布」後，訪客才會看到變更。`,
      confirmLabel: "還原",
      action: () => p.restoreCloud(c.id),
    });
  }
  return (
    <div className="cloud-history">
      <div className="cloud-history-top">
        <p className="small-note">
          每次保存都是一個版本。標示「網站目前版本」的是大家現在看到的內容。
        </p>
        <ArchiveCheck key={[site.id, site.draft, site.published].join("/")} p={p} site={site} restore={restore} />
      </div>
      {state.loading && <p className="small-note">讀取中…</p>}
      {state.error && <p className="small-note error-text">{state.error}</p>}
      <ol className="history-list">
        {state.commits.map((c) => (
          <li key={c.id} className={"history-item" + (c.published ? " is-published" : "")}>
            <div className="history-head">
              <strong>{c.message}</strong>
              {c.auto && <span className="history-auto">自動保存</span>}
              {c.published && (
                <Badge color="teal" variant="soft">
                  網站目前版本
                </Badge>
              )}
              {c.draft && !c.published && (
                <Badge color="amber" variant="soft">
                  最新，尚未發布
                </Badge>
              )}
            </div>
            <div className="history-meta">
              {fmt(c.at)} · {c.author} · <code>{c.short}</code>
            </div>
            {c.changed.length > 0 && (
              <button type="button" className="text-link history-diff-toggle" onClick={() => setOpen(open === c.id ? null : c.id)} aria-expanded={open === c.id}>
                {open === c.id ? "收起" : "看改了什麼"}
              </button>
            )}
            {open === c.id && <DiffView p={p} from={c.parent} to={c.id} files={c.changed} />}
            {c.changed.length > 0 && (
              <details>
                <summary>{c.changed.length} 個檔案</summary>
                <ul>
                  {c.changed.map(([path, kind]) => (
                    <li key={path}>
                      <span className={"chg chg-" + kind}>{KIND[kind] || kind}</span> {path}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {!c.draft && (
              <Button
                size="1"
                variant="ghost"
                disabled={p.busy}
                onClick={() => restore(c)}
              >
                <ArrowCounterClockwise size={14} /> {p.anyDirty ? "先保存修改" : "還原成這一版"}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
