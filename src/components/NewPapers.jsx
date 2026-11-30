// 新論文自動上架 dialog: the papers the weekly ORCID check found that are not
// on the site yet, each with the news item the AI drafted. The teacher adds
// the papers to the publication list (一次匯入) and the news to 最新消息,
// then publishes as usual — nothing was changed before this.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";
import { ArrowsClockwise, BookOpen, Newspaper } from "@phosphor-icons/react";
import { Modal } from "./ui";
import { readNews } from "../site/news.js";
import { newsItem } from "../site/assistant.js";

const today = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const when = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(t) : "");

export default function NewPapers({ p, open, onClose, onPapers }) {
  const siteId = p.cloudSite?.id;
  const [data, setData] = useState(null); // { orcid, checkedAt, items }
  const [drafts, setDrafts] = useState({}); // key → { zh, en }
  const [off, setOff] = useState(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  const show = (r) => {
    setData(r);
    setDrafts(Object.fromEntries(r.items.map((x) => [x.key, { zh: x.news?.zh || "", en: x.news?.en || "" }])));
    setOff(new Set());
  };
  useEffect(() => {
    if (!open || !siteId) return;
    setError(null);
    setNote(null);
    setData(null);
    p.cloudCalls.papers(siteId).then(show).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, siteId]);

  const run = async (work) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const check = () => run(async () => show(await p.cloudCalls.checkPapers(siteId)));
  const picked = (data?.items || []).filter((x) => !off.has(x.key));
  const news = p.siteData ? readNews(p.siteData.text) : null;
  const canNews = !!news?.ok && !news.sheetId;
  const withNews = picked.filter((x) => drafts[x.key]?.zh.trim());
  const addNews = () => {
    const items = withNews.map((x) => newsItem({ date: today(), category: "發表", zh: drafts[x.key].zh.trim(), en: drafts[x.key].en.trim(), link: x.doi ? "https://doi.org/" + x.doi : "" }));
    p.setNewsItems([...items, ...news.items]);
    setNote(`已把 ${items.length} 則消息加到最新消息（還沒發布）。`);
  };
  const addPapers = () => {
    onPapers({ orcid: data.orcid, works: picked.map((x) => ({ title: x.title, doi: x.doi, year: x.year, journal: x.journal })) });
  };
  const done = () =>
    run(async () => {
      show(await p.cloudCalls.dismissPapers(siteId, picked.map((x) => x.key)));
      await p.refreshCloud?.();
    });
  const set = (key, lang) => (e) => setDrafts((d) => ({ ...d, [key]: { ...d[key], [lang]: e.target.value } }));

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="新論文" description="平台每週會看一次你的 ORCID，把還沒放上網站的新論文列在這裡，並請 AI 寫好一則消息草稿。加入後和平常一樣，要按「發布」才會公開。" wide>
      <div className="papers">
        {!data && !error && <p className="muted">正在讀取…</p>}
        {data && !data.orcid && <p className="small-note warn-note">這個網站還沒有記住 ORCID。請到「加論文 › 一次匯入多篇 › ORCID」貼上 ORCID 並勾「記住這個 ORCID」，之後平台每週自動檢查。</p>}
        {data?.orcid && (
          <p className="papers-status">
            <span>
              ORCID {data.orcid}・{data.checkedAt ? `上次檢查 ${when(data.checkedAt)}` : "還沒檢查過"}
            </span>
            <Button size="1" variant="soft" disabled={busy} onClick={check}>
              <ArrowsClockwise size={14} /> {busy ? "檢查中…" : "現在檢查"}
            </Button>
          </p>
        )}
        {data?.orcid && data.items.length === 0 && <p className="muted">沒有新論文：ORCID 上今年和去年的論文都已經在網站上了。</p>}
        {(data?.items || []).map((x) => (
          <section key={x.key} className={"papers-item" + (off.has(x.key) ? " is-off" : "")}>
            <label className="papers-head">
              <input
                type="checkbox"
                checked={!off.has(x.key)}
                disabled={busy}
                onChange={(e) => setOff((s) => {
                  const next = new Set(s);
                  e.target.checked ? next.delete(x.key) : next.add(x.key);
                  return next;
                })}
              />
              <span>
                <strong>{x.title}</strong>
                <small className="muted">
                  {[x.journal, x.year, x.doi && "DOI " + x.doi].filter(Boolean).join("・")}
                </small>
              </span>
            </label>
            {!off.has(x.key) && (
              <div className="papers-news">
                <label className="field">
                  <span>消息草稿（中文）{!x.news?.zh && "：AI 這次沒有寫，可以自己寫或留白"}</span>
                  <textarea rows={2} value={drafts[x.key]?.zh || ""} onChange={set(x.key, "zh")} />
                </label>
                <label className="field">
                  <span>English</span>
                  <textarea rows={2} value={drafts[x.key]?.en || ""} onChange={set(x.key, "en")} />
                </label>
              </div>
            )}
          </section>
        ))}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {note && (
          <p className="settings-ok" role="status">
            {note}
          </p>
        )}
        {data?.items.length > 0 && (
          <div className="papers-actions">
            <Button size="3" disabled={busy || !picked.length} onClick={addPapers}>
              <BookOpen size={18} /> 加入論文清單（{picked.length} 篇）
            </Button>
            <Button size="3" variant="surface" disabled={busy || !withNews.length || !canNews} onClick={addNews}>
              <Newspaper size={18} /> 加到最新消息（{withNews.length} 則）
            </Button>
            <button type="button" className="text-link muted" disabled={busy || !picked.length} onClick={done}>
              這 {picked.length} 篇處理好了，不再提醒
            </button>
          </div>
        )}
        <p className="small-note">消息草稿只根據論文的題目、期刊和年份寫，不會寫研究結果。「加入論文清單」會打開一次匯入，照你網站的格式整理成 APA。</p>
      </div>
    </Modal>
  );
}
