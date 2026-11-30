// 年度成果報告 dialog: pick a year → the papers, news and team that the site
// has for that year, an optional AI summary, and a Word file to download.
import React, { useEffect, useMemo, useState } from "react";
import { Button } from "@radix-ui/themes";
import { DownloadSimple, Sparkle } from "@phosphor-icons/react";
import { Modal } from "./ui";
import { publicationPages } from "./AddPublication";
import { publicationEntries } from "../site/pubExport.js";
import { readNews } from "../site/news.js";
import { peopleIndex } from "../site/contentIndex.js";
import { reportData, reportLists, reportWord } from "../site/report.js";

const THIS_YEAR = new Date().getFullYear();

export default function AnnualReport({ p, open, onClose, membersPage }) {
  const [year, setYear] = useState(THIS_YEAR);
  const [raw, setRaw] = useState(null); // { groups, news, people }
  const [summary, setSummary] = useState("");
  const [highlights, setHighlights] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const siteId = p.cloudSite?.id;
  const canAi = !!p.ai?.available && !!siteId;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setRaw(null);
    setError(null);
    (async () => {
      const groups = [];
      for (const page of publicationPages(p.pages)) {
        const html = await p.ensureLoaded(page);
        if (html) groups.push(...publicationEntries(page, html));
      }
      const news = p.siteData ? readNews(p.siteData.text) : null;
      let people = [];
      if (membersPage) {
        const zh = await p.ensureLoaded(membersPage);
        if (zh) people = peopleIndex(membersPage, zh, null, null);
      }
      if (alive) setRaw({ groups, news: news?.ok ? news.items : [], people });
    })().catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    setSummary("");
    setHighlights("");
  }, [year, open]);

  const data = useMemo(() => (raw ? reportData({ year, ...raw }) : null), [raw, year]);
  const name = p.cloudSite?.name || p.project?.name || "研究室";
  const write = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await p.cloudCalls.reportSummary(siteId, { year, ...reportLists(data) });
      setSummary(r.summary);
      setHighlights(r.highlights.join("\n"));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    const html = reportWord({ name, data, summary: summary.trim(), highlights: highlights.split("\n").map((x) => x.trim()).filter(Boolean) });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + html], { type: "application/msword" }));
    a.download = `annual-report-${year}.doc`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const empty = data && !data.paperCount && !data.news.length;

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="年度成果報告" description="把網站上這一年的論文、消息和團隊整理成一份 Word，評鑑、計畫結案或年度報告可以直接用。內容都來自你的網站，下載後可以再改。" wide>
      <div className="report">
        <label className="field report-year">
          <span>年度</span>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} disabled={busy}>
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={THIS_YEAR - n}>
                {THIS_YEAR - n} 年
              </option>
            ))}
          </select>
        </label>
        {!data && !error && <p className="muted">正在讀網站內容…</p>}
        {data && (
          <>
            <ul className="report-counts">
              <li>
                <strong>{data.paperCount}</strong> 篇論文
              </li>
              <li>
                <strong>{data.news.length}</strong> 則消息與活動
              </li>
              <li>
                <strong>{data.memberCount}</strong> 位目前成員
              </li>
            </ul>
            {empty && <p className="small-note warn-note">網站上沒有 {year} 年的論文或消息。論文要寫出年份（例如 (2026)）、消息要有日期，才會被算進來。</p>}
            {!empty && (
              <>
                <div className="report-ai">
                  <Button variant="soft" color="orange" disabled={busy || !canAi} onClick={write}>
                    <Sparkle size={16} /> {busy ? "AI 正在寫摘要…" : summary ? "請 AI 重寫摘要" : "請 AI 寫年度摘要"}
                  </Button>
                  <span className="small-note">{canAi ? "用 4 點 AI 點數。只根據上面的清單寫，不會編造成果；寫好可以直接改。" : "這個網站沒有開啟 AI，可以自己寫摘要或留白。"}</span>
                </div>
                <label className="field">
                  <span>年度摘要（可留白）</span>
                  <textarea rows={5} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="例如：本研究室今年發表 6 篇論文，主題包括…" />
                </label>
                <label className="field">
                  <span>年度重點（每行一項，可留白）</span>
                  <textarea rows={4} value={highlights} onChange={(e) => setHighlights(e.target.value)} />
                </label>
              </>
            )}
          </>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button size="3" disabled={!data || empty || busy} onClick={download}>
            <DownloadSimple size={18} /> 下載 Word
          </Button>
        </div>
      </div>
    </Modal>
  );
}
