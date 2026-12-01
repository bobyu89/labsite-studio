// 最近的錯誤 (平台設定): what went wrong on the server lately, so that when a
// teacher says "AI 不能用" the admin can see what the AI service answered.
import React, { useEffect, useState } from "react";
import { Button } from "@radix-ui/themes";

const when = (t) => new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(t);
// The page a request came from, in the admin's words.
const WHERE = [
  [/\/wizard\//, "建立網站精靈"],
  [/\/assistant/, "AI 助手"],
  [/\/health/, "網站體檢"],
  [/\/profile-import|\/find-teacher/, "從我的資料帶入"],
  [/\/social-post/, "社群貼文"],
  [/\/report-summary/, "年度成果報告"],
  [/\/papers/, "新論文"],
  [/\/admin\/ai/, "平台設定"],
];
const whereOf = (path) => WHERE.find(([re]) => re.test(path))?.[1] || path;

export default function RecentErrors({ p }) {
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(false);
  const load = () =>
    p.cloudCalls
      .recentErrors()
      .then((r) => {
        setList(r.errors);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const clear = async () => {
    try {
      setList((await p.cloudCalls.clearErrors()).errors);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className="settings-card recent-errors">
      <section>
        <h2>最近的錯誤</h2>
        <p className="muted">老師說「AI 不能用」或畫面出現錯誤時，到這裡看當時發生什麼事。只保留最近 40 筆，不記金鑰和密碼，也不記老師填寫的內容（AI 服務自己的錯誤原文除外）。</p>
        {failed && <p className="error-text">讀不到紀錄，請重新整理頁面。</p>}
        {list === null && !failed && <p className="muted">讀取中</p>}
        {list?.length === 0 && <p className="muted">最近沒有錯誤。</p>}
        {list?.length > 0 && (
          <ul className="recent-errors-list">
            {list.map((e, i) => (
              <li key={e.at + ":" + i}>
                <p className="recent-errors-head">
                  <strong>{when(e.at)}</strong>
                  <span>{whereOf(e.path)}</span>
                  {e.user && <span className="muted">{e.user}</span>}
                </p>
                <p>{e.message}</p>
                {e.detail && <p className="recent-errors-detail">{e.detail}</p>}
                {(e.colo || e.country) && (
                  <p className="muted recent-errors-meta">
                    執行位置 {e.colo || "?"}
                    {e.country ? `，使用者所在 ${e.country}` : ""}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="button-row">
          <Button variant="surface" color="gray" onClick={load}>
            重新整理
          </Button>
          {list?.length > 0 && (
            <Button variant="surface" color="gray" onClick={clear}>
              清除紀錄
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
