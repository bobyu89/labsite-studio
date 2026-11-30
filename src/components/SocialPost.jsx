// 社群貼文 dialog: pick a news item (or write a line) → AI writes posts for
// Facebook, LinkedIn and Threads, each to copy, and a picture to download.
// Nothing is posted anywhere: the teacher copies the text to their own account.
import React, { useEffect, useMemo, useState } from "react";
import { Button } from "@radix-ui/themes";
import { Sparkle, Copy, DownloadSimple } from "@phosphor-icons/react";
import { Modal } from "./ui";
import { readNews } from "../site/news.js";
import { cardColors, drawCard } from "../site/socialCard.js";

const PLACES = [
  ["facebook", "Facebook"],
  ["linkedin", "LinkedIn（中文）"],
  ["linkedin_en", "LinkedIn（English）"],
  ["threads", "Threads／X"],
];

export default function SocialPost({ p, open, onClose }) {
  const news = useMemo(() => (open && p.siteData ? readNews(p.siteData.text) : null), [open, p.siteData]);
  const items = news?.ok ? news.items.slice(0, 12) : [];
  const [pick, setPick] = useState(0);
  const [text, setText] = useState("");
  const [date, setDate] = useState("");
  const [posts, setPosts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(null);
  const [card, setCard] = useState(null); // object URL of the picture
  const siteId = p.cloudSite?.id;
  const name = p.cloudSite?.name || p.project?.name || "";

  useEffect(() => {
    if (!open) return;
    setPosts(null);
    setError(null);
    setCopied(null);
    setPick(0);
    const first = items[0];
    setText(first ? first.content : "");
    setDate(first ? first.date : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => () => card && URL.revokeObjectURL(card), [card]);

  const choose = (i) => {
    setPick(i);
    setText(items[i]?.content || "");
    setDate(items[i]?.date || "");
    setPosts(null);
  };
  const picture = async (headline) => {
    const blob = await drawCard({ headline, name, date, colors: cardColors(p.theme?.text || "") });
    setCard(blob ? URL.createObjectURL(blob) : null);
  };
  const write = async () => {
    setBusy(true);
    setError(null);
    setCopied(null);
    try {
      const link = items[pick]?.content === text && /^https?:/.test(items[pick]?.link || "") ? items[pick].link : p.cloudSite?.url || "";
      const r = await p.cloudCalls.socialPost(siteId, { text, date, link });
      setPosts(r);
      await picture(r.headline);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async (k) => {
    try {
      await navigator.clipboard.writeText(posts[k]);
      setCopied(k);
    } catch {
      setCopied(null);
    }
  };
  const set = (k) => (e) => setPosts((x) => ({ ...x, [k]: e.target.value }));

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="社群貼文" description="選一則最新消息，AI 幫你寫成 Facebook、LinkedIn 和 Threads 的貼文，再配一張圖。平台不會替你發文：複製文字、下載圖片，貼到你自己的帳號。" wide>
      <div className="social">
        {items.length > 0 && (
          <label className="field">
            <span>哪一則消息</span>
            <select value={pick} onChange={(e) => choose(Number(e.target.value))} disabled={busy}>
              {items.map((n, i) => (
                <option key={i} value={i}>
                  {n.date}　{n.content.slice(0, 40)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>要發布的內容（可以直接改）</span>
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} placeholder="例如：本研究室博士生王小明的論文獲刊於 Journal of Advanced Nursing。" />
        </label>
        <div className="report-ai">
          <Button color="orange" disabled={busy || text.trim().length < 6} onClick={write}>
            <Sparkle size={16} /> {busy ? "AI 正在寫…" : posts ? "重新寫" : "寫貼文"}
          </Button>
          <span className="small-note">用 2 點 AI 點數。只用這則消息裡的事實，不會編造人名、數字或研究結果。</span>
        </div>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        {posts && (
          <div className="social-posts">
            {PLACES.map(([k, label]) => (
              <div key={k} className="social-post">
                <div className="social-post-head">
                  <strong>{label}</strong>
                  <Button size="1" variant="soft" onClick={() => copy(k)}>
                    <Copy size={14} /> {copied === k ? "已複製" : "複製"}
                  </Button>
                </div>
                <textarea rows={k === "threads" ? 3 : 6} value={posts[k]} onChange={set(k)} aria-label={label + " 的貼文"} />
              </div>
            ))}
            {card && (
              <div className="social-card">
                <div className="social-post-head">
                  <strong>配圖（1200×630）</strong>
                  <Button size="1" variant="soft" asChild>
                    <a href={card} download={`post-${date || "labsite"}.png`}>
                      <DownloadSimple size={14} /> 下載圖片
                    </a>
                  </Button>
                </div>
                <label className="field">
                  <span>圖上的標題</span>
                  <input value={posts.headline} maxLength={30} onChange={set("headline")} onBlur={() => picture(posts.headline)} />
                </label>
                <img src={card} alt={`配圖：${posts.headline}`} />
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
