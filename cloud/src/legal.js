// 隱私權政策、服務條款、退款說明: three pages the editor host serves at
// /legal/<doc>, written from what the system actually does. Who runs the
// platform (營運者) comes from 平台設定, so the administrator's name and
// address are never in the repository.
//
// These are plain statements of practice, not a lawyer's work: when the code
// changes what is collected, kept or sent elsewhere, change the text here in
// the same commit and move UPDATED.
import { getSettings, setSetting, RepoError } from "./repo.js";

export const UPDATED = "2026-12-20";
export const LEGAL_DOCS = ["privacy", "terms", "refund"];
const TITLES = { privacy: "隱私權政策", terms: "服務條款", refund: "退款與取消說明" };

/* ------------------------------------------------------------ 營運者 */
const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export function cleanOperator(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const email = line(o.email, 200).toLowerCase();
  return {
    name: line(o.name, 80),
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "",
    address: line(o.address, 160),
    taxId: line(o.taxId, 20),
  };
}
export async function operatorOf(env) {
  const raw = (await getSettings(env, ["operator"])).operator;
  try {
    return cleanOperator(JSON.parse(raw || "{}"));
  } catch {
    return cleanOperator({});
  }
}
export async function saveOperator(env, raw, actor) {
  const o = cleanOperator(raw);
  if (!o.name) throw new RepoError(400, "請填寫營運者名稱（個人姓名或單位名稱）。");
  if (!o.email) throw new RepoError(400, "請填寫可以收信的聯絡 Email。");
  await setSetting(env, "operator", JSON.stringify(o), actor);
  return o;
}

/* -------------------------------------------------------------- 內容 */
const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const who = (o) => (o.name ? esc(o.name) : "LabSite 平台管理者");
const mail = (o) => (o.email ? `<a href="mailto:${esc(o.email)}">${esc(o.email)}</a>` : "（營運者尚未提供聯絡 Email；請先向邀請你使用的研究室老師反映）");
const operatorBlock = (o) =>
  `<dl class="who"><div><dt>營運者</dt><dd>${who(o)}</dd></div><div><dt>聯絡方式</dt><dd>${mail(o)}</dd></div>` +
  (o.address ? `<div><dt>地址</dt><dd>${esc(o.address)}</dd></div>` : "") +
  (o.taxId ? `<div><dt>統一編號</dt><dd>${esc(o.taxId)}</dd></div>` : "") +
  `</dl>`;

const privacy = (o) => `
<p class="lead">LabSite 是讓研究室自己建立、修改、發布網站的平台。這份文件說明平台會拿到哪些資料、用來做什麼、放在哪裡、保存多久，以及你可以怎麼要求查看或刪除。</p>
${operatorBlock(o)}

<h2 id="summary">先講重點</h2>
<ul>
  <li>公開的研究室網站<strong>不放追蹤或廣告用的 cookie</strong>，也不使用 Google Analytics 這類追蹤工具。</li>
  <li>造訪統計只記「哪一頁、哪一天、幾次」，不記是誰。</li>
  <li>報名表的資料只有該研究室的老師看得到，最多保存一年。</li>
  <li>不販售資料，不拿資料做廣告。</li>
  <li>使用 AI 功能時，相關內容會送到 AI 服務商處理（見「資料會交給誰」）。</li>
  <li>有些研究室的網站會和「研究平台」連動：只帶入本人同意公開的成員與已發表或已接受刊登的成果，取消公開後會從網站移除（見第三節）。</li>
</ul>

<h2 id="visitors">一、如果你是研究室網站的訪客</h2>
<h3>瀏覽網站</h3>
<p>你打開研究室網站時，平台只把那一頁當天的瀏覽次數加一，不記錄 IP 位址、裝置或任何能認出你的資料，也不在你的瀏覽器放 cookie。和所有網站一樣，代管服務（Cloudflare）在傳送網頁時會處理你的 IP 位址並留下技術性的連線紀錄，用於維持服務與防止濫用。</p>
<p>網站的字型由平台自己的主機提供，你的瀏覽器不會為了字型連到 Google。</p>
<p>老師可以在頁面放入影片或地圖（例如 YouTube、Google 地圖、OpenStreetMap）。有這些內容的頁面，你的瀏覽器會連到該服務，並適用它們自己的隱私權政策。YouTube 影片以「隱私加強模式」嵌入，在你按下播放前不會放追蹤用的 cookie。</p>

<h3>填寫報名表或詢問表</h3>
<ul>
  <li><strong>蒐集的資料</strong>：姓名、Email、學校或單位、身分（例如大學部學生、碩士班學生、臨床工作者）、留言，以及你是從網站的哪一頁送出的。</li>
  <li><strong>目的</strong>：讓該研究室回覆你的詢問、進行招生聯絡。</li>
  <li><strong>誰看得到</strong>：該研究室的老師。平台只是代為保管，不會把這些資料用在其他地方；營運者只在維護系統或處理你的申請時才會接觸。</li>
  <li><strong>保存多久</strong>：最多一年，到期自動刪除；老師也可以提早刪除。</li>
  <li><strong>不填會怎樣</strong>：無法用表單送出詢問，你仍可用網站上的其他聯絡方式。</li>
</ul>
<p>蒐集這些資料的是該研究室；要查詢、更正或刪除你填過的資料，可以直接聯絡該研究室，或寫信給營運者。</p>

<h3>使用訪客問答</h3>
<p>部分網站右下角有「問答」視窗。你輸入的問題會送到 AI 服務商（Anthropic）產生回答，問題的前 200 個字會留在該網站的紀錄裡，讓老師知道訪客常問什麼。紀錄不含你的姓名、Email 或 IP 位址。<strong>請不要在問題裡輸入個人資料。</strong>AI 的回答可能有誤，重要的事請直接向研究室確認。</p>

<h3>未成年人</h3>
<p>平台的對象是大專校院的教師、研究人員與學生，不是為未滿 18 歲的人設計的。未成年人填寫報名表前，請先取得法定代理人同意。</p>

<h2 id="members">二、如果你是登入編輯器的老師、學生或助理</h2>
<h3>平台保存的資料</h3>
<ul>
  <li><strong>帳號</strong>：Email。有設定密碼的話，只保存加鹽雜湊後的結果（PBKDF2-SHA256），平台無法還原你的密碼。登入連結與登入狀態也只保存雜湊值。</li>
  <li><strong>網站內容</strong>：你和同事放進網站的文字、照片與檔案，包含每一次保存的舊版本。</li>
  <li><strong>操作紀錄</strong>：誰在什麼時候保存、發布、還原、邀請或移除成員、使用了哪一種 AI 功能（含 AI 助手請求的開頭一小段文字），用於顯示版本歷史、計算 AI 點數與排查問題。</li>
  <li><strong>研究室檔案</strong>：你在「研究室資料」填寫、提供給 AI 參考的說明。</li>
  <li><strong>錯誤紀錄</strong>：系統出錯時，保留最近 40 筆：時間、出錯的功能、你的 Email、錯誤訊息，以及連線所在的國家。不含你填寫的內容與密碼。</li>
  <li><strong>正在編輯的人</strong>：為了提醒「有人同時在改同一頁」，暫時記錄誰正開著哪個網站。</li>
</ul>
<h3>Cookie 與瀏覽器儲存</h3>
<ul>
  <li><code>ls_session</code>：登入狀態，必要。90 天沒有使用就失效，登出即刪除。</li>
  <li><code>ls_edit</code>：只有從編輯器按「看網站」的人才會有，用來在公開網站上顯示「編輯這一頁」按鈕；可隨時按 × 移除。</li>
  <li>瀏覽器的本機儲存（localStorage）：你的介面偏好、還沒完成的建站草稿、是否看過導覽。這些只留在你的裝置上，不會傳給平台。</li>
</ul>
<p>以上都是提供服務所必需的，沒有追蹤或廣告用途，所以不另外跳出同意視窗。</p>
<p>編輯器、說明書與方案頁本身使用 Google Fonts 的字型，載入時你的瀏覽器會連到 Google。</p>

<h3>AI 功能</h3>
<p>你使用 AI 助手、建立網站精靈、從我的資料帶入、活動快報、網站體檢、社群貼文、年度成果報告等功能時，平台會把完成該功能需要的內容（你輸入的指示、相關頁面的文字、研究室檔案、你上傳的履歷或舊網站文字、照片）送到 AI 服務商處理。請不要把不應外流的資料（例如未發表的研究資料、他人的個人資料、病人資料）交給 AI 功能。</p>

<h2 id="platform">三、如果研究室的網站和研究平台連動</h2>
<p>研究平台是同一位營運者提供給研究室內部使用的另一套系統，用來管理成員與研究成果。平台管理者把某個研究室網站和研究平台上的老師對應起來之後，才會有下面的資料往來；沒有對應的網站完全不受影響。</p>
<h3>從研究平台帶進網站的資料</h3>
<ul>
  <li><strong>老師的公開簡介</strong>：姓名、職稱、簡介、專長、學經歷、對外聯絡的 Email、電話、辦公室與 ORCID。</li>
  <li><strong>研究成果</strong>：已發表或已接受刊登的論文書目（題目、作者、期刊、年份、卷期頁碼、DOI、連結）。還沒被接受的稿件不會帶進來。</li>
  <li><strong>成員名單</strong>：本人同意公開的成員的姓名、身分別（例如碩士班、博士班）、研究方向、加入與畢業年份。不含 Email、電話、學號或成績。</li>
</ul>
<p>這些資料每小時核對一次，目的只有一個：讓老師在研究平台改一次，公開網站就跟著更新。帶進來的內容會成為網站內容的一部分，和其他內容一樣保存在版本歷史裡。</p>
<h3>取消公開</h3>
<p>成員在研究平台取消公開，或某筆成果被撤下後，下一次核對（一小時內）就會從公開網站移除，先前分享出去的草稿預覽連結同時失效；在確認移除乾淨之前，網站的成員頁與論文頁會暫時無法瀏覽，舊版本也不能把這些資料再放回公開網站。為了做到這件事，平台會保存一份「已撤下項目」的對照紀錄（項目代號、姓名或題目，以及當時放在哪一頁），只用來防止這些資料再被公開；該成員重新同意公開時解除，否則在網站存在期間持續保存。網站解除與研究平台的對應時，先前自動帶入的成員與成果也會一併從網站移除。老師自己手動打進網站的名字不在自動移除的範圍，系統會提醒老師確認。</p>
<p>要取消公開或更正這些資料，請在研究平台上修改，或告訴你的指導老師；也可以寫信給營運者。</p>
<h3>用研究平台的登入進入編輯器</h3>
<p>老師可以從研究平台直接進入編輯器，不用再登入一次。這時由 Cloudflare Access 確認你已經登入研究平台，並把你的 Email 交給 LabSite 核對是否有網站的權限；LabSite 不會拿到你在研究平台的密碼或其他資料。</p>
<h3>回報給研究平台的資料</h3>
<p>每次核對後，LabSite 會告訴研究平台結果：是哪個網站、成功或失敗、新增、更新、移除各幾筆、有幾筆等老師發布。只有狀態與數字，不含網站內容或任何人的姓名。</p>
<h3>透過研究平台傳來的修改指示</h3>
<p>研究平台開放「用訊息修改網站」後，老師傳的那一句話（例如「把電話改成…」）會由研究平台轉交給 LabSite，再送到 AI 服務商產生修改；結果只會存成草稿，由老師確認後才發布。LabSite 的操作紀錄只記是誰、改了哪一頁，不保存那句話的原文。訊息在通訊軟體與研究平台那一端如何處理，依研究平台的說明。</p>

<h2 id="processors">四、資料會交給誰</h2>
<p>平台不販售資料，只在提供服務所需的範圍內，交給下列服務商處理：</p>
<div class="table"><table>
  <thead><tr><th>服務商</th><th>用途</th><th>處理的資料</th></tr></thead>
  <tbody>
    <tr><td>Cloudflare</td><td>代管編輯器、公開網站與資料庫</td><td>全部資料；資料庫位於亞太地區（日本），網頁由離你最近的節點傳送</td></tr>
    <tr><td>GitHub</td><td>網站內容的異地備份（放在不公開的儲存庫）；從 GitHub 匯入的網站</td><td>網站的檔案（不含帳號、密碼與報名表資料）</td></tr>
    <tr><td>Anthropic（Claude）</td><td>AI 功能、訪客問答</td><td>該次請求的內容；經由美國的主機送出</td></tr>
    <tr><td>OpenAI、Google（僅在管理者另外啟用 GPT 或 Gemini 時）</td><td>AI 功能</td><td>該次請求的內容</td></tr>
    <tr><td>Google Fonts</td><td>字型</td><td>公開網站：由平台主機代為取得，不含訪客資料。編輯器：你的瀏覽器直接連線</td></tr>
    <tr><td>Crossref、ORCID</td><td>查詢論文資料</td><td>DOI 或 ORCID 編號（公開資訊）</td></tr>
    <tr><td>研究平台（同一位營運者的另一套系統，同樣放在 Cloudflare）</td><td>成員與成果同步、從研究平台登入（僅限已對應的網站）</td><td>收到：老師簡介、成果書目、同意公開的成員名單。送出：同步結果的狀態與筆數</td></tr>
  </tbody>
</table></div>
<p>這些服務商多數位於中華民國境外（主要是美國與日本），你的資料會因此傳輸到境外。各家如何處理資料，以它們自己的條款與隱私權政策為準。依 Anthropic 的商業條款，經 API 送出的內容預設不會用來訓練模型；OpenAI 與 Google 的做法依其各自的 API 條款。</p>
<p>除此之外，只有在法律要求（例如法院或主管機關依法調取）時，才會提供資料。</p>

<h2 id="retention">五、保存多久</h2>
<ul>
  <li>報名表資料：最多一年。</li>
  <li>登入狀態：90 天沒有使用即失效；登入連結用過或過期即失效。</li>
  <li>錯誤紀錄：最近 40 筆，新的蓋掉舊的。</li>
  <li>草稿預覽連結：最長 30 天，可以隨時撤銷；用訊息修改時產生的預覽連結 30 分鐘後失效。</li>
  <li>研究平台的「已撤下項目」對照紀錄：到該成員重新同意公開為止，否則在網站存在期間持續保存。</li>
  <li>網站內容、版本歷史、操作紀錄、造訪統計：網站存在期間持續保存；網站或帳號刪除後，會在合理時間內從資料庫移除，異地備份會在下一次整理時移除。</li>
</ul>

<h2 id="rights">六、你的權利</h2>
<p>依個人資料保護法，你可以就自己的個人資料：查詢或請求閱覽、請求給複本、請求補充或更正、請求停止蒐集、處理或利用，以及請求刪除。</p>
<ul>
  <li>老師可以自己在編輯器刪除報名表資料、移除成員，並隨時下載整個網站的檔案。</li>
  <li>其他請求（例如刪除帳號或整個網站、查詢平台保存了你的哪些資料），請寫信到：${mail(o)}。我們會在收到後 30 天內處理並回覆；為了避免資料被別人冒名刪除，可能會先向你確認身分。</li>
</ul>

<h2 id="security">七、怎麼保護資料</h2>
<p>全程以 HTTPS 傳輸；密碼、登入連結與登入狀態只保存雜湊值；AI 金鑰與備份權杖只存在伺服器端，不會傳到任何人的瀏覽器；每個網站只有它的成員與平台管理者可以編輯。沒有任何系統能保證絕對安全；如果發生影響你個人資料的事故，我們會儘快通知受影響的人。</p>

<h2 id="changes">八、這份文件的更新</h2>
<p>平台的功能改變時，這份文件會跟著更新，並修改最上方的日期。有重大改變（例如多蒐集一種資料，或多一個處理資料的服務商）時，會在編輯器裡通知使用者。</p>

<section id="en" lang="en">
<h2>For visitors of a lab website (English summary)</h2>
<p>LabSite hosts websites that research labs build and maintain themselves. The platform is run by ${who(o)}; contact: ${mail(o)}.</p>
<ul>
  <li><strong>Browsing.</strong> No tracking or advertising cookies and no analytics tool. The platform only counts how many times each page was viewed per day; it does not record who you are. The hosting provider (Cloudflare) processes your IP address to deliver the page. Fonts are served from the platform's own host. Pages with an embedded video or map connect your browser to that service.</li>
  <li><strong>Enquiry form.</strong> Your name, email, affiliation, status (for example student or clinician), message and the page you sent it from are used by that lab to reply to you and for recruitment contact. Only the lab's teachers can read them. Entries are deleted after one year at most.</li>
  <li><strong>Question window.</strong> Your question is sent to an AI provider (Anthropic) to produce the answer, and its first 200 characters are kept so the lab can see what visitors ask. Please do not enter personal data.</li>
  <li><strong>If you are listed as a lab member.</strong> Some sites take their member list and publications from the lab's internal research platform. Only members who agreed to be listed are included (name, programme, research direction, years). When you withdraw that consent on the research platform, you are removed from the public site within the hour.</li>
  <li><strong>Your rights.</strong> You may ask to see, correct or delete the personal data you submitted: contact the lab, or write to the address above. We reply within 30 days.</li>
</ul>
</section>
`;

const terms = (o) => `
<p class="lead">使用 LabSite（下稱「平台」）建立、修改或發布網站，就表示你同意這份條款。平台目前是公測階段。</p>
${operatorBlock(o)}

<h2>一、平台提供什麼</h2>
<p>平台提供網頁編輯器、公開網站的代管、版本保存與 AI 輔助功能，讓研究室不需要寫程式就能維護自己的網站。各方案包含的內容與 AI 點數，以<a href="/pricing.html">方案頁</a>為準。</p>

<h2>二、帳號</h2>
<ul>
  <li>帳號以 Email 識別，由平台管理者或研究室老師邀請加入。請使用你本人能收信的 Email。</li>
  <li>請保管好你的密碼與登入連結，不要轉給別人。用你的帳號做的事，由你負責；發現帳號被別人使用時，請立刻通知營運者。</li>
  <li>老師可以邀請學生、助理一起編輯，並決定他們能不能直接發布。老師要對自己網站的成員名單負責。</li>
</ul>

<h2>三、你的內容</h2>
<ul>
  <li><strong>內容是你的。</strong>你放進網站的文字、照片與檔案，權利仍屬於你或原權利人。你同意平台為了提供服務而保存、備份、顯示這些內容，並在你使用 AI 功能時把相關內容送給 AI 服務商處理。</li>
  <li><strong>你要有權使用它們。</strong>請只放你有權使用的照片、圖表、字型與文字。刊登成員的姓名、照片、Email 等個人資料前，請先取得本人同意；刊登病人或研究參與者的資料前，請確認符合倫理審查與相關法規。</li>
  <li><strong>平台提供的素材。</strong>內建的圖示、插圖與版型可以用在你透過平台建立的網站上；各素材的來源與授權列在素材庫中。</li>
  <li><strong>你可以帶走。</strong>你可以隨時下載整個網站的檔案。</li>
</ul>

<h2>四、不可以做的事</h2>
<ul>
  <li>刊登違法、侵害他人權利、詐欺、誤導或冒用他人身分的內容。</li>
  <li>刊登沒有根據的醫療宣稱，或可能被誤認為醫療建議而沒有適當說明的內容。</li>
  <li>散布惡意程式、寄送垃圾訊息，或用報名表蒐集與招生、詢問無關的個人資料。</li>
  <li>干擾平台運作、嘗試取得別人網站或帳號的存取權，或以自動化方式大量消耗 AI 與系統資源。</li>
</ul>
<p>違反時，營運者可以先暫停該網站或帳號，並通知你說明原因；情節嚴重或經通知仍未改善者，可以終止服務。</p>

<h2>五、AI 功能</h2>
<ul>
  <li>AI 產生的文字、翻譯、摘要與建議可能有錯，也可能不適合你的情況。<strong>發布前請自己看過</strong>；發布出去的內容由發布的人負責。</li>
  <li>AI 用量以點數計算，每月重新計算，沒用完的不累積。點數的算法以方案頁為準。</li>
  <li>訪客問答的回答由 AI 依網站內容產生，不代表研究室或平台的正式答覆。</li>
</ul>

<h2>六、費用</h2>
<p>公測期間所有功能免費。開始收費前，會至少提前一個月在編輯器與方案頁公告價格與付款方式；屆時你可以選擇付費、留在免費方案，或下載網站後離開。已發布的網站不會因為方案到期而下線。退款與取消的方式見<a href="/legal/refund">退款與取消說明</a>。</p>

<h2>七、服務的穩定性與變更</h2>
<ul>
  <li>我們會盡力維持服務穩定並定期備份，但不保證服務不中斷、沒有錯誤，也不保證備份在所有情況下都能還原。重要內容請自行下載保存一份。</li>
  <li>公測期間，功能可能調整或移除。會影響你已發布網站的重大變更，會事先通知。</li>
  <li>平台如果要停止服務，會至少提前 60 天通知，並讓你下載網站的全部檔案。</li>
</ul>

<h2>八、責任範圍</h2>
<p>在法律允許的範圍內，營運者對於因使用或無法使用平台所造成的間接損害、營業損失或資料遺失不負賠償責任；因可歸責於營運者的事由造成損害時，賠償以你在事件發生前 12 個月內實際支付給平台的費用為上限。這不影響消費者保護法等法律賦予你、且不得以約定排除的權利。</p>

<h2>九、終止</h2>
<p>你可以隨時停止使用，並要求刪除你的帳號或網站（方式見<a href="/legal/privacy#rights">隱私權政策</a>）。刪除後，公開的網站會下線，資料依隱私權政策所述的期間移除。</p>

<h2>十、條款的修改與適用法律</h2>
<p>條款修改時會更新最上方的日期；重大修改會至少提前 30 天在編輯器裡通知，你在生效後繼續使用即表示同意。本條款以中華民國法律為準據法。</p>
`;

const refund = (o) => `
<p class="lead"><strong>公測期間不收費，所以目前沒有任何款項需要退還。</strong>以下是開始收費後預定採用的原則，先寫出來讓你知道方向；正式收費前會公告定案的版本，內容若有不同，以定案版本為準。</p>
${operatorBlock(o)}

<h2>一、價格怎麼算</h2>
<ul>
  <li>價格以新臺幣計、含稅，列在<a href="/pricing.html">方案頁</a>。發票或收據的開立方式，會在正式收費前公告。</li>
  <li>沒有設定費、沒有超額自動加收：AI 點數用完後，AI 功能暫停到下個月 1 日，不會自動扣款。</li>
  <li>升級或降級依剩下的天數計算差額。</li>
</ul>

<h2>二、取消</h2>
<ul>
  <li>你可以隨時取消，不需要說明理由，也不需要打電話。</li>
  <li><strong>月繳</strong>：取消後，付費功能用到當期結束，之後回到免費方案；當期費用不退。</li>
  <li><strong>年繳</strong>：取消後，付費功能用到你指定的日期為止（見下方退款）。</li>
  <li>取消後，網站不會下線，內容與舊版本都保留；只是回到免費方案的額度與功能。</li>
</ul>

<h2>三、退款</h2>
<ul>
  <li><strong>第一次付款後 14 天內</strong>：可以全額退款（已代購的網域費用除外，見下）。</li>
  <li><strong>年繳、超過 14 天</strong>：退還尚未開始的整月份；已經使用的月份以月繳價格計算。</li>
  <li><strong>平台停止服務或長時間無法使用</strong>：依未使用的期間按比例退還。</li>
  <li>退款會退回原付款方式，收到申請後 14 個工作天內處理。</li>
</ul>

<h2>四、代購的網域</h2>
<ul>
  <li>方案含網域時，註冊與續約費用在方案有效期間內由平台負擔。</li>
  <li>網域一經註冊，註冊商不退費，所以這部分不在退款範圍內。</li>
  <li>方案停止後，你可以要求把網域轉移給你自己保管；轉移之後的續約費用由你自行向註冊商支付。沒有要求轉移的網域，會在到期時不再續約。</li>
</ul>

<h2>五、怎麼申請</h2>
<p>寫信到：${mail(o)}，說明你的帳號 Email、網站名稱，以及要取消或退款的項目。</p>
`;

const BODY = { privacy, terms, refund };

const CSS = `:root{color-scheme:light dark;--ink:#1c1b19;--soft:#55524c;--line:#dcd9d2;--paper:#fbfaf7;--accent:#0d6557}
@media (prefers-color-scheme:dark){:root{--ink:#eceae4;--soft:#b3afa6;--line:#3b3934;--paper:#191816;--accent:#6fd0bd}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:1.0625rem/1.85 system-ui,-apple-system,"Segoe UI","Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif}
.wrap{max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
nav{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;margin-bottom:2.5rem;font-size:.95rem}
nav a[aria-current=page]{color:var(--ink);font-weight:700;text-decoration:none}
a{color:var(--accent);text-underline-offset:.2em}
a:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:2px}
h1{margin:0 0 .25rem;font-size:2rem;line-height:1.3}
h2{margin:2.75rem 0 .75rem;font-size:1.3rem;line-height:1.45}
h3{margin:1.75rem 0 .5rem;font-size:1.0625rem}
p,ul{margin:0 0 1rem}
ul{padding-left:1.4rem}
li{margin-bottom:.4rem}
.date{margin:0 0 2rem;color:var(--soft);font-size:.95rem}
.lead{font-size:1.125rem}
.who{margin:1.5rem 0 0;padding:1rem 1.25rem;border:1px solid var(--line);border-radius:.5rem}
.who div{display:flex;flex-wrap:wrap;gap:0 1rem}
.who dt{flex:0 0 5.5rem;color:var(--soft)}
.who dd{flex:1 1 14rem;margin:0;overflow-wrap:anywhere}
.table{overflow-x:auto;margin:0 0 1rem}
table{width:100%;min-width:34rem;border-collapse:collapse;font-size:.95rem}
th,td{padding:.6rem .75rem;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--soft);font-weight:600}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.92em}
#en{margin-top:3.5rem;padding-top:.5rem;border-top:1px solid var(--line)}
footer{margin-top:3.5rem;padding-top:1.25rem;border-top:1px solid var(--line);color:var(--soft);font-size:.95rem}`;

// → the whole page, or null for a name that is not one of the three.
export function legalPage(doc, operator) {
  if (!LEGAL_DOCS.includes(doc)) return null;
  const o = cleanOperator(operator);
  const nav = LEGAL_DOCS.map((d) => `<a href="/legal/${d}"${d === doc ? ' aria-current="page"' : ""}>${TITLES[d]}</a>`).join("");
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLES[doc]}｜LabSite</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<nav aria-label="平台文件"><a href="/">LabSite</a>${nav}<a href="/pricing.html">方案</a></nav>
<main>
<h1>${TITLES[doc]}</h1>
<p class="date">最後更新：${UPDATED}</p>
${BODY[doc](o).trim()}
</main>
<footer>有任何問題，請聯絡營運者：${mail(o)}</footer>
</div>
</body>
</html>
`;
}
