// 邀請老師自己建立網站.
//   BuildInviteCard (admin): an Email → a sign-in link and a message to send;
//                            the invitations so far, and what became of them.
//   BuildWelcome (teacher):  two steps after opening the link — set a password
//                            (the sign-up), then run the 建立網站精靈.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";
import { Sparkle, Copy, Key, CheckCircle, UserPlus, Trash } from "@phosphor-icons/react";
import { BUILD_POINTS } from "../site/aiPoints.js";

const day = (t) => (t ? new Intl.DateTimeFormat("zh-TW", { month: "long", day: "numeric" }).format(t) : "");

export const inviteMessage = (link, origin) =>
  [
    "老師好，邀請您在 LabSite Studio 建立研究室網站。",
    `1. 打開這個連結登入（只能用一次，${day(link.expiresAt)}前有效）：${link.url}`,
    "2. 先設定密碼，之後換電腦就用您的 Email 和這組密碼登入。",
    "3. 按「開始建立網站」，回答幾個關於研究室的問題，AI 會規劃網站結構、推薦風格、寫好中英文初稿，大約 10 分鐘。",
    "建好的網站要按「發布」才會公開，在那之前只有您看得到。",
    `使用說明：${origin}/manual.html`,
  ].join("\n");

const STATE = { waiting: "等待老師建立", built: "已建立網站", expired: "已過期" };

export function BuildInviteCard({ p }) {
  const [email, setEmail] = useState("");
  const [link, setLink] = useState(null);
  const [list, setList] = useState(null);
  const [copied, setCopied] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    p.cloudCalls
      .buildInvites()
      .then((r) => setList(r.invites))
      .catch(() => setList([]));
  }, []);
  const make = async () => {
    setBusy(true);
    setError(null);
    setCopied(null);
    try {
      const r = await p.cloudCalls.createBuildInvite(email.trim());
      setLink(r);
      setList((await p.cloudCalls.buildInvites()).invites);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async (what, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setCopied(null);
    }
  };
  const cancel = async (who) => {
    try {
      setList((await p.cloudCalls.cancelBuildInvite(who)).invites);
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <section className="open-card build-invite">
      <UserPlus size={28} />
      <h3>邀請老師自己建立網站</h3>
      <p>
        輸入老師的 Email，產生一條連結傳給他。老師打開後先設定密碼（就是註冊），接著自己用 AI 精靈建立研究室網站，建好的網站自動歸他管理。每條邀請可以建立一個網站、精靈可以用 {BUILD_POINTS} 點 AI 點數（每次規劃 4 點），30 天內有效。
      </p>
      <div className="invite-row">
        <input
          className="invite-email"
          type="email"
          placeholder="老師的 Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-label="要邀請的老師 Email"
        />
        <Button onClick={make} disabled={!email.trim() || busy}>
          <Sparkle size={15} /> 產生邀請連結
        </Button>
      </div>
      {link && (
        <div className="build-invite-result">
          <div className="invite-row">
            <input readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label={"給 " + link.email + " 的邀請連結"} />
            <Button size="1" variant="soft" onClick={() => copy("url", link.url)}>
              <Copy size={14} /> {copied === "url" ? "已複製" : "複製連結"}
            </Button>
          </div>
          <label className="build-invite-message">
            <span>連同這段說明一起傳（LINE 或 Email）：</span>
            <textarea readOnly rows={9} value={inviteMessage(link, location.origin)} onFocus={(e) => e.target.select()} />
          </label>
          <Button size="2" onClick={() => copy("msg", inviteMessage(link, location.origin))}>
            <Copy size={15} /> {copied === "msg" ? "已複製邀請訊息" : "複製邀請訊息"}
          </Button>
          <span className="small-note">
            連結只能用一次，{day(link.expiresAt)}前有效；老師登入後 {day(link.buildUntil)}前都可以建立網站。連結等於他的帳號，請直接傳給老師本人。
          </span>
        </div>
      )}
      {error && <span className="error-text small-note">{error}</span>}
      {list?.length > 0 && (
        <div className="build-invite-list">
          <h4>已經邀請的老師</h4>
          <ul>
            {list.map((x) => (
              <li key={x.email}>
                <span>{x.email}</span>
                <span className={"build-state build-state--" + x.state}>{STATE[x.state]}</span>
                <span className="muted">
                  {day(x.at)}邀請・AI {x.aiUsed}/{BUILD_POINTS} 點
                </span>
                {x.state === "waiting" && (
                  <button type="button" className="icon-link" aria-label={"取消對 " + x.email + " 的邀請"} title="取消邀請" onClick={() => cancel(x.email)}>
                    <Trash size={16} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function BuildWelcome({ me, onSetPassword, onStart, onBrowse, compact }) {
  const unavailable = "建站精靈尚未啟用。請聯絡邀請你的管理者，或先看看設計展示廊。";
  const done = me.hasPassword || me.via !== "session";
  if (compact)
    return (
      <div className="message build-banner" role="status">
        <Sparkle size={20} />
        <span>
          <strong>你可以建立自己的研究室網站。</strong>{me.ai ? "用 AI 精靈回答幾個問題就好，" : unavailable}{day(me.build.expiresAt)}前有效。
        </span>
        {onBrowse && (
          <Button size="2" variant="surface" color="gray" onClick={onBrowse}>
            先看設計
          </Button>
        )}
        <Button size="2" onClick={onStart} disabled={!me.ai}>
          開始建立網站
        </Button>
      </div>
    );
  return (
    <section className="build-welcome" aria-labelledby="build-welcome-title">
      <h2 id="build-welcome-title">歡迎！兩個步驟建立你的研究室網站</h2>
      <p className="muted">建好的網站要按「發布」才會公開，在那之前只有你看得到。邀請 {day(me.build.expiresAt)}前有效。</p>
      <ol className="build-steps">
        <li className={done ? "is-done" : ""}>
          <div>
            <h3>{done ? <CheckCircle size={20} weight="fill" /> : <Key size={20} />} 註冊：設定密碼</h3>
            <p>之後換電腦或用手機，就用你的 Email（{me.email}）和這組密碼登入。</p>
          </div>
          {done ? (
            <span className="build-done">已完成</span>
          ) : (
            <Button size="3" onClick={onSetPassword}>
              設定密碼
            </Button>
          )}
        </li>
        <li className={done ? "" : "is-locked"}>
          <div>
            <h3>
              <Sparkle size={20} /> 用 AI 精靈建立網站
            </h3>
            <p>{me.ai ? "回答幾個關於研究室的問題，AI 會規劃網站結構、推薦風格、寫好中英文初稿，你每一步都可以改。大約 10 分鐘。" : unavailable}</p>
            {!done && <p className="small-note">請先完成第 1 步。</p>}
            {onBrowse && (
              <button type="button" className="text-link" onClick={onBrowse}>
                先到設計展示廊看看有哪些樣子
              </button>
            )}
          </div>
          <Button size="3" onClick={onStart} disabled={!done || !me.ai}>
            開始建立網站
          </Button>
        </li>
      </ol>
    </section>
  );
}
