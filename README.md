# LabSite Studio

雲端版本的老師登入、固定版發布、私有 GitHub 備份、ZIP 校驗和研究室平台同步，請見 [雲端維護說明](cloud/README.md)。本機可用 Node 24 執行 `npm run backup:verify -- site.zip` 檢查新版備份。

研究室網站工作台。核心是**真實網站模式**：直接開啟 `sung-lab-website`、`ycho-lab-website` 這類靜態網站的原始檔，用拖拉與表單修改內容，寫回原檔；設計、腳本與其餘原始碼一字不改。範例模式（虛構的「知行研究室」）仍保留，並改用 IndexedDB 保存草稿。

**線上版**：<https://bobyu89.github.io/labsite-studio/>（推到 `main` 會由 GitHub Actions 自動建置部署）。

**LabSite Cloud（v4.0）**：老師不需要 GitHub，用 Email 和密碼登入，編輯、保存版本、自己發布；網站由 Cloudflare 提供。架構、本機開發與部署步驟見 [`cloud/README.md`](cloud/README.md)。

**模板、元件庫與外觀（v4.2）**：

- **從模板建立網站**：雲端首頁的「從模板建立網站」用 `templates/<id>/` 開新網站，研究室名稱自動換進所有頁面，建立後先不公開。第一個模板是「導引」（`templates/basic/`，院內導引標示風格，中英雙語 5 頁）。
- **元件庫**：每個網站在 `labsite/` 帶自己的區塊元件。編輯器的「從元件庫新增區塊」先在這一頁裡預覽，再插入；任何區塊都能「加入元件庫」存回去。規則見 [`docs/markup-convention.md`](docs/markup-convention.md) 第 7 節。
- **外觀**：所有模板共用同一套 HTML 結構，外觀只在 `css/theme.css`。「外觀」分頁可以改顏色、字體、圓角，或按「產生 6 組」自動產生通過 WCAG AA 對比檢查的方案，預覽即時更新，保存後整站套用，內容一字不動（`src/site/themes.js`）。
- **版型（v4.3）**：同一套 HTML 可以有多種版型，每種版型是一組 `site.css` + `theme.css`，放在網站的 `labsite/skins/`。「外觀」分頁可以在「導引」與「圖譜」（解剖圖譜圖版風格）之間切換，可選擇保留目前的配色；保存後整站換版型，文字、圖片與區塊都不變。
- **AI 外觀（v4.4）**：雲端版的「外觀」分頁可以用一句話描述想要的感覺，由 Claude 產生 3 組配色與字體，伺服器修正到 WCAG AA 才回傳，每站每天 20 次。需要管理者設定 `ANTHROPIC_API_KEY`，見 [`cloud/README.md`](cloud/README.md)。
- **圖片（v4.5）**：上傳或拖放的照片先在瀏覽器縮到最長邊 1600px 並轉成 WebP，檔名帶內容雜湊（同名照片不再互相覆蓋）；可以把照片拖到圖片欄位或預覽裡的圖片上；「照片庫」列出網站所有圖片，可重複使用、刪除沒用到的（會檢查頁面、CSS 與網站資料的引用）。
- **動畫（v4.5）**：「外觀」選全站動畫風格（不要／輕微／活潑，寫在 `theme.css` 的 `--motion`），每個區塊可另選進場動畫（淡入、上升、滑入、依序出現、不要），預覽的 ▷ 從頂端播放一次；系統設定「減少動態效果」的訪客一律不播放。元件庫新增「成果數字」（數字跳動）與「大事記」（時間軸）。
- 設計系統：[`DESIGN.md`](DESIGN.md)；產品脈絡：[`PRODUCT.md`](PRODUCT.md)。

## 學術資料中心

從「今天想改什麼」或左欄「資料 → 學術資料中心」進入。頁面與段落仍在左側。右欄輸入時，中間會用目前的版型預覽對應位置。網址來源僅供檢視。

- **即時預覽**　切換中英文欄位時，預覽會跟著顯示對應語言。用上方選單核對其他位置，或切換電腦和手機尺寸。窄螢幕可按「看即時預覽」及「回到欄位」。輸入期間只更新預覽。切換「招生資訊」和「論文成果」會保留尚未套用的內容，每一項分別核對。

- **招生資訊**　選擇碩士班、博士班及研究助理的狀態，視需要設定西元學年度和截止日，或自訂中英文說明。基本範本有 10 頁共 12 處。舊站可勾選偵測到的純文字段落。
- **論文成果**　可搜尋標題、作者、年份和 DOI。分欄論文能編輯兩種語言的標題與出處，共用年份、作者及連結。只有作者和年份相符時，先核對兩筆原文，再決定一起或分開編輯。整段引用保留格式，可點選開啟原區塊。雲端版新增論文時可查 DOI。
- **核對與保存**　按「預覽變更」看原文、更新內容和受影響的位置。「訪客預覽」可切換手機、電腦、修改前後和語言，用綠框定位每處變更。此畫面使用站內檔案，不載入外部服務或雲端報名表。返回核對並確認後才會套用到草稿，完成畫面可整批復原。
- **送審與發布**　保存後，雲端站的助理可送給老師。送審及發布視窗依同一對已保存版本顯示招生與分欄論文的差異。若有其他人保存，老師需重新核對。立即發布後可直接開啟這次更新的中英文公開頁。若要撤回，在結果視窗按「回到上一版」即可復原公開內容並保留新草稿。招生報名表的開關獨立生效，請老師另外核對。
- **核對公開版**　雲端站可在「招生資訊」按「查看與核對」。若草稿與公開版的招生內容不同，會分別列出兩版文字、語言與位置，並提供對應的公開頁連結。老師可選核對依據，視需要填下次核對日，再按「確認公開內容正確」。核對只留下團隊紀錄，不會保存草稿、發布網站或變更報名表。助理能查看紀錄與準備草稿。
- **到期提醒**　台北時間到了核對日，或公開版距離招生截止日剩七天以內時，「我的網站」和編輯器會顯示提醒。即使目前頁面沒有招生欄位，或草稿已改成截止，也能看見公開版的狀態。只在站內提醒，不寄信。自訂文字可設定核對日，系統不會推測句子裡的日期。
- **截止後再次更新**　台北時間過了截止日，打開有狀態欄位的草稿、執行網站體檢或發布前檢查，也可看到提醒。「填入本期已截止」只把招收中的類別改為已截止，並清除日期。仍需預覽、保存和發布。過期或不一致的公開文字須先修正並發布，才能登記核對。

使用既有的 HTML、版本紀錄及權限。欄位規則見 [網站標記慣例](docs/markup-convention.md#7a-學術資料中心)。撤回與公開版核對需要同步更新編輯器與 Cloudflare API Worker，沿用既有 D1 資料表。沒有前一個公開版本時不提供撤回。

### 離線試用老師的編輯器

執行 `npm run demo:studio`，用瀏覽器開啟 `tools/academic-demo/dist/index.html`。原指令 `npm run demo:academic` 仍可使用。這個單檔使用正式編輯器、內建「知行研究室」範本及分頁內的暫存資料，無需登入。

1. 點預覽中的首頁標題，輸入新標題並按 Enter。右欄和左側段落名稱會一起更新。從點進同一段到離開算一次修改，按 Esc 取消這次輸入。
2. 按「保存」後，再按「看網站」核對訪客版。確認「模擬發布」才會更新訪客版。「回到上一版」會還原訪客版，保留草稿。
3. 從「試用選項」選「載入已截止的招生範例」，或到「資料 → 學術資料中心 → 查看與核對」設定未來日期，再從「試用選項」按「模擬到核對日」。

預覽的「自適應寬度」隨中欄伸縮。「電腦尺寸」以 1200 px 排版，「手機尺寸」以 390 px 排版，寬度不足時等比例縮小。大視窗可同時核對電腦和手機。手機上用「網站結構」「看預覽」「改欄位」切換，按「⋯」可開啟更多工具。

離線版只會在本分頁暫存草稿、圖片、模擬發布版本及核對紀錄。重新整理或關閉分頁即清除。實際帳號、多人協作及正式發布需要雲端站。

## 換一台電腦繼續開發

需要 Node 24 以上（測試與本機雲端用到 Node 內建的 SQLite）。

```bash
git clone https://github.com/bobyu89/labsite-studio.git
cd labsite-studio
npm ci
npm --prefix cloud ci
npm test
```

**本機跑雲端版**：建立 `cloud/.dev.vars`（不在 git 裡），內容如下，然後建置並啟動。

```
DEV_AUTH=on
DEV_USER_EMAIL=bobyu89@gmail.com
SITE_URL_TEMPLATE=http://127.0.0.1:8788/{slug}/
```

```bash
npm run build
npm --prefix cloud run dev:node
```

編輯器在 <http://127.0.0.1:8787>，公開網站在 <http://127.0.0.1:8788/<代稱>/>。想測邀請連結登入，改用 `dev:node:invite`，再用 `npm --prefix cloud run invite -- 你的Email --local` 產生連結。

**部署到 Cloudflare**：每台電腦第一次要先登入 wrangler，之後就能部署。

```bash
npx --prefix cloud wrangler login
npm --prefix cloud run deploy
```

**不在 GitHub 上、換電腦要重建的東西**：`cloud/.dev.vars`、本機測試資料 `cloud/.wrangler/`、`labsite.local.json`、`node_modules/`、`dist/`。正式資料都在 Cloudflare 的 D1，不受影響。

**Windows 注意**：Cloudflare 官方的 `wrangler dev` 需要較新版的 Microsoft Visual C++ 可轉散發套件；沒有的話用上面的 `dev:node`，跑的是同一份 Worker 程式。

目前進度與決策紀錄：[`cloud/README.md`](cloud/README.md)（架構、部署、選用功能）、[`VALIDATION.md`](VALIDATION.md)（每一版驗證了什麼、還沒驗證什麼）、[`docs/plan-2026-09.md`](docs/plan-2026-09.md)（原始規劃）。

## 開啟方式

- **線上版 + GitHub 直接編輯**（建議）：打開上面的網址 → 「從 GitHub 直接編輯」→ 用 GitHub 登入（或貼上 token）→ 選擇儲存庫 → 開啟並編輯。每次「保存此頁」就是一個 commit，網站的 GitHub Pages 一兩分鐘後自動更新，不需要本機 clone 或 git。登入按鈕需要先部署一次 OAuth 服務，步驟見 [`worker/README.md`](worker/README.md)；在那之前可用 fine-grained token（只需 `Contents: Read and write` 權限、限定兩個網站 repo）。
- **快速檢視**：直接用瀏覽器開啟 `dist/index.html`。真實網站模式在 Chrome／Edge 可用「選擇資料夾」；其他瀏覽器只能用線上唯讀模式。
- **開發模式**（建議）：
  1. `npm ci`
  2. 複製 `labsite.local.example.json` 為 `labsite.local.json`，把 `siteDir` 改成你 clone 下來的網站資料夾（絕對或相對路徑皆可）。也可改用環境變數 `LABSITE_SITE_DIR`。
  3. `npm run dev`，開啟 `http://127.0.0.1:4180`，在「真實網站」頁按「開啟 ＜資料夾名＞」。
- 本機儲存依瀏覽器及網址隔離；直接開啟檔案與 localhost 預覽不共用草稿。

## 真實網站模式（v3 新增）

| 功能 | 行為 |
| --- | --- |
| 開啟來源 | **GitHub 儲存庫**（API 讀寫；每次保存是一個 commit，頁面、換的圖片與 `js/data.js` 走 Git Data API 一起提交，「全部保存」也只有一個 commit；未登入可唯讀）、本機資料夾（File System Access API，Chrome／Edge）、開發伺服器指定的資料夾（任何瀏覽器）、GitHub Pages 網址（唯讀，可下載修改後的頁面） |
| 頁面 | 根目錄與 `en/` 下所有 `.html`，中文與英文分組；在預覽裡點導覽連結會切換到對應頁面 |
| 區塊 | `<body>` 直屬的 `<section>`：拖拉或按鈕排序、複製、刪除；分隔線與前置註解跟著區塊移動 |
| 欄位 | 選定區塊內每一段文字（含 `<span>` 高亮片段）、連結網址、圖片 `src`／`alt`；點預覽中的元素即跳到對應欄位 |
| 項目清單（v3.1） | 自動偵測「同一容器下 tag 與 class 相同的重複元素」：成員卡、研究領域卡、文獻 `<li>`、表格列、膠囊標籤、條列 `<li>`。可新增（複製鄰近項目）、刪除、拖拉排序；巢狀清單（卡片裡的學經歷條列、標籤）一樣可編輯；`1. 2. 3.` 這類編號會自動重排 |
| 圖片 | 更換圖片先暫存在瀏覽器並立即出現在預覽，保存該頁時才寫入網站的 `assets/`（與頁面同一個 commit）；`src` 改為相對路徑（英文頁自動加 `../`） |
| 中英對照（v3.2） | 每頁自動配對 `x.html` ↔ `en/x.html`，一鍵切換語言；「中英對照」分頁把同一區塊的中文與英文欄位逐一並排，直接翻譯。新增／刪除／排序區塊或項目時，只要兩頁結構相同就自動同步到另一語言頁（新項目先帶原文）；結構不同的頁面在選單標 ⚠ 並停止同步，可用「檢查全部頁面的結構」一次載入所有配對頁 |
| 頁面與選單（v4.16） | 「頁面與選單」分頁讀網站自己的選單（`js/components.js` 的 `NAV_ITEMS`，或 `js/data.js` 的 `NAV`）：拖拉排序、改中英文名稱、建立下拉選單並把頁面移進去、從選單移除（頁面保留）。**新增頁面**：以任一頁為範本複製頁首頁尾與樣式（可選連內容一起複製，或只留橫幅＋一個標題文字區塊），中英文各一頁、網址由英文名稱產生，同時寫進選單與 `sitemap.xml`，立刻存成一個版本。**刪除頁面**：中英文一起刪、從選單與網站地圖移除，先列出哪些頁面還連到它。只改選單裡你動到的那幾行，原檔其他部分（含換行格式）不變 |
| 直接打字（v4.16） | 在預覽裡點標題或段落就能直接改字（Enter 完成、Esc 取消），左邊欄位同步更新；粗體、連結等格式保留，若打字時刪掉了格式會自動還原並提示改用左邊欄位。卡片、照片、會跳動的數字不能直接打字 |
| 影片與地圖（v4.16） | 「＋ 影片／地圖」：貼 YouTube 網址（含 youtu.be、Shorts、播放清單、指定起始秒數）或 Google 地圖網址／嵌入程式碼／直接打地址，插入一個沿用網站標題樣式的區塊。影片用 youtube-nocookie 隱私模式；只接受 YouTube 與 Google 地圖的嵌入網址，其他網址一律拒絕。編輯器預覽中以縮圖卡片代替（沙盒裡無法播放），網站上是真的播放器與地圖 |
| 最新消息（v4.17） | 「最新消息」分頁：新增、修改、刪除首頁的最新消息（`js/data.js` 的 `FALLBACK_NEWS`，依日期自動排序，含英文內容與連結），保存後發布。原本從 Google 試算表讀消息（`SHEET_ID`）或重要活動（`EVENTS_SHEET_ID`）的網站，每小時的排程會把試算表現有的內容複製進 `FALLBACK_NEWS`／`FALLBACK_EVENTS`、清空試算表 ID（原 ID 留在註解）並存成一個版本；網站沒有其他未發布的修改時直接發布（`cloud/src/sheets.js`）。編輯器裡也可以按「現在就搬進來」。試算表本身不會被修改 |
| 新增論文（v4.18） | 左上角「快速新增 › ＋ 論文」：貼上整段引用文字，自動帶出加粗的姓名與斜體的期刊名稱並預覽；加入後排在清單最前面、其餘重新編號，中英文頁可一起加 |
| AI 助手（v4.18，LabSite Cloud） | 編輯畫面右下角的 AI 助手標誌打開浮動視窗（可拖曳、收起後保留對話），用一句話寫想怎麼改；助手回覆提案卡片（修改文字、新增最新消息、修改研究室資料、新增論文），可先改再按「套用」，不會自己發布。管理者在「平台設定」放 Anthropic API 金鑰、設定每日次數與可用的網站；沒有金鑰時不顯示。使用時，正在編輯的那一頁文字與老師寫的要求會送到 Anthropic 的 API |
| 一次匯入多篇論文（v4.22，LabSite Cloud） | 「新增論文」視窗的「一次匯入多篇」：DOI／PMID 清單、Zotero／EndNote 匯出的 BibTeX 或 RIS、ORCID。每篇照清單格式預覽，網站上已有的自動標出不勾，加入時依年份新到舊。記住 ORCID 後，編輯器每天最多查一次 ORCID，左上角提醒還沒放上網站的論文（ORCID iD 存在 D1 `settings` 的 `orcid:<siteId>`） |
| 中英不同步提醒（v4.22，LabSite Cloud） | 與上次發布的版本比較：一種語言的段落改了、另一種沒跟著改，或英文頁有新加的中文，段落清單標「英文未更新／中文未更新／還有中文沒翻」，右欄可「請 AI 助手翻譯」「自己改」「不用改」（記在這台瀏覽器） |
| 發布前檢查（v4.22 加強） | 另外列出中英不同步，以及這次改過頁面上打不開的外部連結（伺服器 `/api/sites/:id/check-links`：DOI 用 doi.org handle API，其他網址只有 404／410 或連不上才算壞，403 與逾時不算）；開啟 AI 助手的網站可一鍵請助手檢查各頁錯字 |
| 看改了什麼（v4.23，LabSite Cloud） | 「舊版本」每一版、發布視窗都能看差異：逐頁逐段「改前／改後」、改動的字標色，連結與圖片也列出（`src/site/diff.js`、`DiffView.jsx`，透過 `/api/sites/:id/files/*?ref=<版本>` 讀檔） |
| 學生改、老師核准（v4.23） | 成員身分 `editor`（老師，可發布）／`contributor`（學生、助理，只能存草稿）；管理者在「成員」設定。學生按「請老師發布」送出請求（D1 settings `review:<siteId>`），老師在「我的網站」與編輯器看到，可發布或退回留言；發布後請求清除。伺服器端擋下學生的發布 |
| 誰也在編輯（v4.23） | 編輯器每 30 秒回報正在改的頁面（D1 `presence`，90 秒沒回報就不算），上方顯示其他人；同一頁時以橘色提醒 |
| 相簿 AI 一起寫說明（v4.23） | 「活動照片」一次幫沒有說明（或只有日期）的照片寫說明，一次最多 20 張，寫完要看過再保存 |
| 活動快報（v4.24，AI） | 照片＋一句話 → AI 寫中英文消息與照片說明（`/api/sites/:id/quick-news`，計入 AI 每日次數），看過後加到最新消息與活動相簿 |
| 學期更新（v4.24） | 成員頁的「成員」清單：畢業移到「畢業成員」、年級加一、新成員（每行一位，或交給 AI 助手整理履歷）；英文頁清單一致時一起處理（`src/site/semester.js`、`SemesterWizard.jsx`） |
| 匯出論文清單（v4.24） | 依年份範圍、清單、中英文頁匯出 Word（HTML 版 .doc，APA 懸掛縮排）或文字（`src/site/pubExport.js`） |
| 造訪統計（v4.24） | 公開網站每次打開網頁就在 D1 `page_views`（網站、日期〔台灣時間〕、頁面）加一，不用 cookie、不記訪客、排除機器人；「我的網站 › 造訪」看近 30 天（`/api/sites/:id/stats`） |
| 預約發布（v4.24） | 老師選時間（最多 90 天內），設定保存在 `schedule:<siteId>`。排程每 10 分鐘檢查一次，只發布預約時核對的版本。手動發布會取消預約（`cloud/src/schedule.js`） |
| 撤回剛才的發布 | `POST /api/sites/:id/publish/undo` 只接受發布時取得的 `undoId` 和當時的版本組合。Worker 在 `publish-undo:<siteId>` 記下前一版，核對發布人、目前權限、檔案及隱私限制，再於同一筆 D1 交易更新公開版本並消耗紀錄。不能自行指定目標版本。 |
| QR Code（v4.24） | 這一頁或首頁的公開網址，SVG／PNG 下載（`qrcode-generator`，MIT） |
| 論文與成員總表（v4.25） | 「資料 › 論文與成員總表」：所有論文清單（中英文頁）整理成一張表（`src/site/contentIndex.js`），標出重複、英文頁沒有、只有英文頁有、沒有 DOI、看不出年份；可刪重複、加到英文頁、找 DOI（`/api/lookup/search`，Crossref 標題搜尋，只列標題相近的）。成員中英文與照片狀態並列。這是把內容從「網頁上的字」變成「資料」的第一步 |
| 前 10 分鐘引導（v4.25） | 範本建立的網站在左上角顯示「把範本變成你的網站」六步驟，依發布前檢查的範例文字／範例照片自動打勾（`GettingStarted.jsx`） |
| 今天想改什麼／新手步驟（v4.25） | 打開網站先看到大按鈕首頁（`StartScreen.jsx`，只列這個網站有的功能，並提醒待核准、未發布、中英不同步），可勾「下次直接進入」；第一次使用有逐步亮出畫面重點的新手步驟（`Tour.jsx`，localStorage `labsite.tour.v1`） |
| 建立網站精靈（v4.26，AI） | 管理者「建立新網站：AI 精靈」：認識研究室 → 網站結構 → 風格（二十二種版型、二十四個風格包＋AI 配色）→ 內容初稿 → 建立。`POST /api/admin/wizard/plan`（`aiSitePlan`，只用老師給的事實）、`/api/admin/wizard/themes`；建立時 `POST /api/sites` 帶 `wizard`，由 `src/site/wizard.js` 把初稿填進 `labsite/template.json` 的 `slots`、刪掉不要的頁面（NAV、導引帶、連結一起）、改英文名稱、研究室資料與配色；`wizardPreview.js` 在瀏覽器即時預覽首頁 |
| 分享草稿（v4.27） | `preview_links`（migration 0007）；公開網站 `/<slug>/_draft/<token>/` 顯示最新草稿或固定版本，頁面標示「草稿預覽」、`X-Robots-Tag: noindex`、不計入造訪；1～30 天到期、可收回（`/api/sites/:id/preview-links`） |
| 在頁面上留言（v4.27） | `comments`（migration 0007）；每段可留言、已處理、刪除（留言的人或老師）；段落清單數字、今天想改什麼提醒；段落移動後依標題找回（`Comments.jsx`） |
| 網站體檢（v4.27） | `src/site/health.js` 依最新消息日期、論文與成員總表、發布前檢查、中英不同步、未發布天數、留言、造訪找出問題並加權排序；開啟 AI 時 `/api/sites/:id/health`（`aiHealth`）挑 5 件、白話說明、指出英文首頁的錯句（只接受原文裡有的句子） |
| 設計規範（v4.28） | `src/site/design.js`：8 個領域規則、兩種頁面語域、34 條反模式、12 個指令；`designBrief` 由 `cloud/src/ai.js` 的 `withDesign` 放進每個 AI 請求的系統提示；全文 `docs/DESIGN-STANDARD.md` |
| 自動設計檢查（v4.28） | `src/site/designCheck.js` 18 條（漸層、卡片、emoji、置中、灰字、動畫、空詞、輪播、計數器、PDF、字體、連結文字、對比、標題、字級、照片大小、成員照片比例與職稱）；讀頁面、CSS、檔案大小與圖片檔頭，不用 AI；九種版型與十一個風格包本身都是零 |
| 設計規範指令（v4.28） | AI 助手 12 個按鈕；`/api/sites/:id/assistant` 接 `command`，只帶該指令的規則領域、伺服器端只保留它允許的修改種類；更沉穩／更醒目可提出 `set_theme`（編輯器先檢查對比） |
| 研究室檔案（v4.28） | `src/site/labProfile.js`；`GET/PUT /api/sites/:id/lab`（老師可改），存在 `settings` 的 `lab:<siteId>`；精靈的回答自動成為第一版；所有 AI 請求帶入 |
| 學術風格包（v4.28） | `src/site/stylePacks.js` 六包（版型＋色彩變數＋字體＋語氣）；精靈的風格步驟改成挑風格包，AI 依研究主題推薦（`aiSitePlan` 的 `pack`、`one_line`） |
| 一鍵修正（v4.29） | `src/site/autofix.js`（中英間距與全形標點、PDF 連結標示、成員照片目標形狀與裁切框、圖片換新路徑、補替代文字）＋ `useProject` 的 `autoFix`（縮圖用 `prepareImage`、裁切用 canvas，新檔名寫進每一頁）；`AutoFix.jsx` 先列改前改後再套用 |
| 老師邀請學生（v4.29） | `GET/POST /api/sites/:id/team`、`DELETE /team/:email`、`POST /team/:email/link`：老師只能加、移除「學生、助理」；登入連結只給只屬於這個網站的學生（避免冒用其他老師），每站每天 30 條、最多 40 位成員；`TeamDialog.jsx` |
| 每月體檢（v4.29） | `PUT /api/sites/:id/health-report` 存 `settings` 的 `health:<siteId>`（分數、件數、前三件）；`/api/me` 帶回；超過 30 天開網站時自動跑（不用 AI）；開始畫面與「我的網站」顯示 |
| 從我的資料帶入（v4.30） | `POST /api/sites/:id/import-profile`：履歷 PDF（以 document 送給 Claude）、Word（瀏覽器用 `src/site/docxText.js` 取出文字）或舊網站網址（`cloud/src/webText.js`：只抓公開 http(s)、同站最多 3 個論文／簡歷頁）→ `aiProfileImport` 結構化（簡介、學經歷、研究主題、計畫、獲獎、論文、聯絡）；`ProfileImport.jsx` 把文字交給 AI 助手提案、論文交給一次匯入（`start.entries`）；算一次 AI（`ai_import`） |
| 第一次使用（v4.30） | 新使用者（沒看過導覽）在開始畫面看到三步驟：設定密碼、把資料放進網站、完成第一個修改並發布（第一次發布顯示「完成第一次發布！」）；只有一個網站的老師登入後直接進入；留言移到欄位下方 |
| 新手畫面（v4.30） | 「今天想改什麼」前五次只顯示 6 個常用按鈕，其他收進「更多功能」；對話框的關閉鈕不再自動跳出提示，Esc 一次就關 |
| 整站讀取（v4.31） | `cloud/src/webText.js` `crawlSite`：從給的網址（或勾選的多個網址）出發，同主機、同資料夾（`scopeOf`，例如 `/~wang/`）最多 20 頁，論文／簡歷頁優先，每批 4 頁並行；連到的履歷 PDF 最多 2 份一起交給 `aiProfileImport` |
| AI 上網找老師（v4.31） | `POST /api/sites/:id/find-teacher`：`aiFindTeacher` 用 `web_search_20260209`＋`web_fetch_20260209`（各限 6、5 次，處理 `pause_turn`），只保留搜尋／讀取結果裡出現過的網址（`seenUrls`、`readFindResult`），附原因與可信度；老師勾選後交給整站讀取；找到 ORCID 時論文走一次匯入；算一次 AI（`ai_search`） |
| AI 助手選模型（v4.32） | `src/site/aiModels.js`：標準（Claude Opus 5.5）、省錢（Claude Sonnet 5.5）、最省（Claude Haiku 5.5）。管理者在「平台設定」勾選開放哪些與預設（D1 `settings` 的 `ai_assist_models`）；老師在助手視窗切換（記在瀏覽器 `labsite.ai.model`），`/api/sites/:id/assistant` 接 `model`，不在開放清單就用預設；最省不帶伺服器端 fallback。紀錄寫成「〔模型〕…」。其他 AI 功能固定用標準 |
| AI 助手換模型提供商（v4.34） | 模型用名稱顯示：Claude Fable 5.2、Opus 5.5、Sonnet 5.5、Haiku 5.5，加上管理者加入的 GPT（OpenAI）與 Gemini（Google）模型，以及「自動」（`needOf`／`autoPick`：錯字格式用快的、翻譯改寫用強的，同級先選 Claude）。`cloud/src/providers.js`：OpenAI Chat Completions（`json_object`）、Gemini `generateContent`（`application/json`），回覆照 Claude 的規則清理；金鑰 `ai_key_openai`／`ai_key_google` 只寫不讀，儲存前先列出模型確認（`PUT/DELETE /api/admin/ai/providers/:p`、`GET …/models`）。沒有金鑰的公司，其模型老師看不到。舊的 opus／sonnet／haiku 設定自動對應 |
| 邀請老師自己建立網站（v4.33） | `cloud/src/build.js`：管理者 `POST /api/admin/build-invites` 產生登入連結並在 D1 `settings` 存 `build:<email>`（30 天、精靈 30 次 AI、一個網站）。受邀老師登入後 `/api/me` 帶 `build`，「我的網站」顯示兩步驟（設定密碼 → 精靈，`BuildInvite.jsx`）；`/api/wizard/plan|themes` 對受邀老師開放並計次，`POST /api/sites` 只接受 basic 模板加 `wizard`，建好後把老師加為成員（老師）並結束邀請。管理者可看狀態、取消（`GET/DELETE /api/admin/build-invites`） |
| 方案與價格頁（v4.33，草稿） | `public/pricing.html`（`/pricing.html`，`noindex`，平台內沒有連結）：免費、PRO（NT$590／月，年繳 NT$5,900）、MAX（NT$1,490／月，年繳 NT$14,900）、系所方案；AI 次數標準模型算 2 次。只是頁面，尚未限制任何功能、沒有付款 |
| AI 點數（v4.35） | `src/site/aiPoints.js`：AI 用量改用點數，1 點約台幣 1 元的 AI 費用。AI 助手依模型 1／2／4／8 點（GPT、Gemini 依等級 1／2／4），活動快報與照片 1、配色與體檢 2、精靈規劃 4、從我的資料帶入 10、上網找老師 15。`events.points`（migration 0008）記每次的點數，舊紀錄依功能估算；每站每天上限 `ai_daily_points`（預設 80，舊的次數設定 ×4），受邀建站 120 點 |
| 精靈草稿與建完帶入資料（v4.35） | `SiteWizard.jsx`：填過的內容存在瀏覽器（`labsite.wizard.draft.v1:<email>`），下次接著填，建好後清除；建好後 `sessionStorage` 的 `labsite.afterWizard` 讓編輯畫面直接打開「網站建好了！把你的資料帶進來」（`ProfileImport` 的 `welcome`） |
| AI 助手邊寫邊顯示（v4.35） | `POST /api/sites/:id/assistant?stream=1` 回 JSON lines（`text` 片段、最後 `done` 或 `error`）；Claude 用 `stream: true`，GPT／Gemini 一次送完；`src/site/streamJson.js` 的 `partialString` 從還沒寫完的 JSON 取出回覆文字 |
| 方案（v4.36） | `src/site/plans.js`：公測版（預設，等於原本的行為）、免費版、Pro、Max 的限制表——每月／每天 AI 點數、模型級距 `maxTier`（Claude、GPT、Gemini 都依級距 1 快速…4 最強）、成員數、網站數、進階功能（`FEATURES`）、頁尾標示、自己的網域。`cloud/src/plans.js`：D1 `settings` 的 `plan:<siteId>`（方案、到期日、網域、`parent`）與 `domain:<host>`；到期自動回免費版。伺服器在 `aiGate`（每月點數以方案內所有網站合計）、`usableModels`、`needFeature`、成員上限強制；Max 的老師可用精靈再建網站（`joinPlan`，點數記在主要網站）。管理者 `PUT /api/admin/sites/:id/plan`（`PlanSettings.jsx`） |
| 頁尾標示與自己的網域（v4.36） | `cloud/src/sites.js`：免費版網站的 HTML 在送出時於 `</body>` 前加一行「Made with LabSite」（ETag 不同，改方案立即生效，不動網站檔案）；`hostRoute` 讓非平台網域依 `domain:<host>`（含 www）對應到網站，整個網域就是那個網站。網域由管理者在 Cloudflare 代買並接到 `labsite-sites`，步驟見 `docs/HANDOVER.md` |
| 新論文自動上架（v4.37） | `cloud/src/papers.js`：每小時的排程裡，對記住 ORCID、方案含此功能、一週沒檢查的網站查 ORCID；今年與去年、不在論文頁上的最多 5 篇，`aiPaperNews` 寫中英文消息草稿（2 點），存 `papers:<siteId>`。`NewPapers.jsx` 加入論文清單（接一次匯入）與最新消息；`GET /papers`、`POST /papers/check`、`POST /papers/dismiss` |
| 年度成果報告（v4.37） | `src/site/report.js`：`reportData`（該年的論文、消息、目前成員）、`reportWord`（Word 開得了的 HTML）；`POST /report-summary`（`aiReportSummary`，4 點，只依清單寫）；`AnnualReport.jsx` |
| 社群貼文（v4.37） | `POST /social-post`（`aiSocialPost`，2 點）→ Facebook、LinkedIn 中英、Threads 與配圖標題；`src/site/socialCard.js` 在瀏覽器用 canvas 畫 1200×630 配圖（網站自己的顏色）；`SocialPost.jsx`。平台不代發文 |
| 招生報名表（v4.37） | `cloud/src/visitors.js`：`form:<siteId>` 設定；公開網站在指定頁（與英文頁）的 `</main>` 前加上表單（`formHtml`，含個資告知與同意）；`POST <網站>/_form` 只收同網站來源，隱藏欄位與填寫時間擋機器人，每站每天 40 筆；D1 `form_entries`（migration 0009），一年後刪除。老師專用：`GET/PUT /form`、`PUT/DELETE /form/entries/:id`；`VisitorTools.jsx` 的 `FormInbox` |
| 訪客問答小幫手（v4.37） | `ask:<siteId>` 設定；公開網站每頁加上右下角視窗（`askHtml`）；`POST <網站>/_ask` → `answerVisitor`：已發布頁面轉成文字（依語言，最多 6 萬字）交給 Claude Haiku 5.5（`aiVisitorAnswer`），只依網站內容回答；每題 1 點算在網站點數、每天 60 題，超過時回一句請改用聯絡方式；問題記在 `events`（`ai_ask`，不記是誰）。Max 方案；`AskSettings` |
| AI 轉送（v4.43） | `cloud/src/relay.js`：Durable Object `AiRelay` 建在 `us` 管轄區（保證只在美國執行），只轉送 Anthropic／OpenAI／Gemini 的請求、不存資料；`viaRelay(env, fetchImpl)` 包住所有 AI 呼叫，沒有綁定或轉送失敗時直接送出。`GET /api/where` 回報請求進來的機房與轉送所在地。`wrangler.api.toml`：`AI_RELAY` 綁定＋`new_sqlite_classes`；`[placement]` 只是提示 |
| 五個新版型（v4.44） | 人像 `portrait`、大字 `wordmark`、脈動 `pulse`、留白 `airy`、林間 `grove`，各配一個風格包（人物為先、大字海報、照護脈動、極簡留白、林間靜養）。五個版型共用 `tools/skins/base.css`，各自只寫首頁主視覺（`tools/skins/<id>.css`）；`npm run skins`（`tools/build-skins.js`）組成 `templates/basic/labsite/skins/<id>/site.css`，動畫區塊從 `css/site.css` 複製。標記不變，所以編輯、中英對照、區塊庫、動畫設定照舊。版面參考自管理者有授權的設計庫，樣式、圖形全部自己寫，沒有使用對方的程式碼、圖片或影片 |
| 四個差異大的版型（v4.45） | 管理者看過 v4.44 的五套後覺得「都好像」（都是淺底、黑色膠囊選單，內頁同一份樣式）。新增夜色 `night`（整站深色、`color-scheme: dark`、照片鋪滿首頁第一屏）、色塊 `block`（滿版原色、6px 黑線、直角）、側欄 `rail`（1080px 以上選單固定在左側直欄，中英並列）、圓潤 `bloom`（膠囊選單、拱門照片、圓形成員照），各配風格包：夜班燈火、原色色塊、側欄索引、圓潤暖陽。同樣由 `tools/skins/base.css`＋`tools/skins/<id>.css` 組成，但這四個連選單、內頁標題、卡片、清單、頁尾一起改。夜色與色塊的風格包帶 `--on-zone`／`--on-join`（放在分區色上的文字不是白色）。設計是自己畫的，沒有參考外部設計庫。 |
| 九個參考 MotionSites 版面的版型（v4.46） | 管理者要求「參考 MotionSites」並回覆「都做」。從設計庫挑的九個設計各取一個版面特徵，樣式全部重寫在同一份頁面標記上：框線 `frame`、方格 `bento`、拼貼 `mosaic`、田野 `field`、終端 `terminal`（深色）、圖鑑 `almanac`、破曉 `dawn`、繪本 `storybook`、朱紅 `lacquer`；風格包：製圖框線、名片方格、拼貼展牆、田野筆記、黑底終端、博物圖鑑、破曉微光、繪本封面、朱紅大字。展示廊變成 24 套、版型 22 種。沒有使用 MotionSites 的程式碼、文字、圖片、影片或 3D 素材，字體與配色另外挑。做法同 v4.45（`tools/skins/<id>.css` → `npm run skins`）。各版型的特徵與限制見 `docs/DESIGN-STANDARD.md`。v4.45 的四套仍保留。 |
| 用訊息修改網站＋研究室平台入口（v4.47） | 伺服器端把一句話變成草稿上的修改：`cloud/src/remote.js`（`remoteEdit` 選頁→AI 助手 `remote` 模式→套用→存版本→預覽連結；`remoteUndo`；`remotePublish`；`remoteSites`；`remoteLoginLink`）。純邏輯在 `src/site/remoteEdit.js`（`pickPage`、`applyCards`、`safeEdit`、`remoteSummary`）與 `src/site/merge.js`（行差異、三方合併）。Worker 沒有 DOM，用 linkedom（`cloud/src/dom.js` 動態載入、`src/site/serverDom.js` 修正跳脫）；linkedom 寫回的 HTML 與瀏覽器不同，所以只把改到的幾行併回原檔並驗證。入口 `cloud/src/entry.js`：具名進入點 `remote`，只能經服務綁定呼叫（`/sites`、`/edit`、`/undo`、`/publish`、`/login`），呼叫方負責確認身分並傳 email；只有老師可用。編輯器 API 另有 `POST /api/sites/:id/remote/edit|undo|publish`。研究室平台與 LINE 那一側尚未接上 |
| 研究平台整合（v4.48） | `cloud/src/platform.js`：服務綁定 `LAB_PLATFORM`（`lab-platform#LabSiteBridge`）的 `siteData(email)` 取老師的論文、同意公開的學生與個人資料；管理者設定每個網站對應的老師（`platform:<id>`、測試連線）；編輯器「從研究平台同步」預覽（`DiffView` 的 `texts`）後存成版本；每小時的排程存「研究平台同步」版本，網站沒有其他未發布修改時直接發布，否則顯示「研究平台有 n 項更新待發布」；學生取消同意公開時，移除會單獨套用在公開版本上並發布（`repo.js` `sideCommit`）；同步紀錄 `platform_syncs`（migration 0010）。純邏輯 `src/site/platformSync.js`（`planSync`、`cleanSiteData`、`formatPub`）。`GET /sso`：Access 只保護這個路徑（`SSO_ACCESS_AUD`），認得的人建立登入。步驟見 `cloud/README.md`「研究平台整合」。 |
| 平台文件與自家字型（v4.49） | 三份公開文件由 API Worker 產生：`cloud/src/legal.js`（`legalPage`；`/legal/privacy`、`/legal/terms`、`/legal/refund`，`wrangler.api.toml` 的 `run_worker_first` 加了 `/legal/*`；改內容時一併改 `UPDATED`）。營運者名稱與聯絡 Email 不寫在程式庫，存在設定 `operator`（`GET/PUT /api/admin/operator`，畫面在平台設定的 `OperatorSettings.jsx`）。連結：登入畫面、「我的網站」、方案頁、說明書；公開網站在報名表、訪客問答與免費版頁尾（`privacyUrl`，`cloud/src/visitors.js`）。字型：`cloud/src/fonts.js`，公開主機送出 HTML 與 CSS 時把 Google Fonts 的網址改成 `<網站>/_fonts/…`（`ownFonts`），由 Worker 代為取得樣式與字型檔（`serveFont`，只接受這兩種形狀、不帶訪客的任何標頭），訪客的瀏覽器不再連到 Google；網站檔案本身不改。方案頁：「多數研究室的選擇」改成「建議方案」，AI 訓練的說明補上 GPT／Gemini，補上網域續約與退款 |
| 檢查後的修正（v4.42） | 標註清單在助手回答後才清空（`send` 回傳是否成功）、可拖拉排序（`useDragReorder`＋方向鍵）；展示廊改用原生 `<dialog>.showModal()`，受邀老師未設密碼時先要求設定；`?ls-edit` 轉址收掉開頭多餘的斜線；精靈點數事後入帳用 `"settle"`（封頂、不丟錯）；非預期錯誤只記種類與位置；「全部套用」逐張等畫面更新 |
| 最近的錯誤（v4.41） | `cloud/src/errlog.js`：`app.onError` 把每個 5xx 記到 `settings` 的 `errors`（最多 40 筆）：時間、路徑、使用者、訊息、`colo`、國家；AI 失敗另記 AI 服務的原話（`aiError` 的 `.detail`，不回傳給使用者）；金鑰樣式的字串會遮掉。`GET/DELETE /api/admin/errors`；`RecentErrors.jsx` 在平台設定 |
| API 執行位置與 AI 錯誤訊息（v4.40） | `cloud/wrangler.api.toml`：`[placement] region = "aws:ap-northeast-1"`（`/api/*` 固定在東京附近執行，避免被導到 AI 服務不接受的地區）、`[observability]`。`aiError` 把 401（金鑰無效）和 403（服務拒絕連線）分成兩則訊息；`app.onError` 記錄 5xx 的路徑與 `colo`。精靈的 AI 點數在 AI 回答成功後才扣（`useBuildAi(..., charge)`） |
| 標註多處、還原這次修改（v4.39） | `Assistant.jsx`：`標註多處，一次送出`（每頁的標註存在元件狀態；`notesMessage` 組成一則編號的要求，最多 12 項、每項 300 字；可帶入這一頁未處理的留言，回答後一鍵標成已處理）；預覽以 `pins` 訊息在區塊左上角畫編號（`preview.js` 的 `drawPins`）。每張已套用的卡片記下 `restore`（頁面套用前後的 HTML、外觀變數、網站欄位、消息），`還原這次修改` 用 `restorePlan` 判斷；文字修改可單獨退回，其餘在該頁又改過時先問；`useProject.setPageHtml` 寫回整頁（可用復原取消） |
| 編輯這一頁（v4.39） | `cloud/src/sites.js`：`<網站>/?ls-edit=on` 設 `ls_edit=1` cookie（路徑限該網站，180 天）後轉回原網址，`off` 清掉；帶這個 cookie 的 HTML 請求在 `</body>` 前加上 `editBar`（連到 `STUDIO_URL/?edit=<slug>&page=<path>&sec=<畫面上的區塊>`），ETag 加 `e`、`Cache-Control: private`、`Vary: Cookie`，且不計入造訪。沒有 cookie 的請求完全不變。cookie 只決定按鈕顯不顯示，不是登入。編輯器端 `editRequest`（`src/site/cloud.js`）讀網址、`CloudShell` 開啟該網站該頁該區塊；「看網站」連結用 `withEditButton` |
| 設計展示廊（v4.39） | `DesignGallery.jsx` ＋ `src/site/gallery.js`：六個學術風格包各一張即時預覽（`designPreview` 用 `previewHtml` 把模板套上版型與配色，放進 `<iframe srcdoc sandbox>` 縮小顯示；頁面回報高度，滑過時捲動）；可切換五個頁面、依版型篩選；大圖可切換電腦／手機。「用這個設計開始」開 AI 精靈並固定該風格包（`SiteWizard` 的 `startPack`，AI 的推薦不會蓋掉）；管理者可直接建立（`POST /api/sites` 帶 `wizard: { theme }`）。取代原本「新增網站（直接用模板）」的下拉選單 |
| 撤銷登入連結（v4.38） | `cloud/src/sessions.js`：`openInvites`（還沒用過、還沒過期的連結；id 是資料庫存的雜湊，不能還原成連結）、`revokeInvite`、`revokeInvitesFor`。`GET /api/admin/invites`、`DELETE /api/admin/invites/:id`（只有管理者）。撤銷是把那一筆刪掉，已經用過的連結不動、已登入的人不受影響。取消「邀請老師自己建立網站」時，那位老師還沒打開的連結一起撤銷。介面在 `CloudShell.jsx` 的 `OpenInvites`（管理者 › 產生登入連結） |
| 發布前檢查：無障礙與手機版（v4.25） | 缺 viewport（警示）、固定寬度超過 480px、缺 lang、h1 數量、標題層級跳過、沒有文字的連結、「點這裡」類連結、iframe 沒有 title |
| 自動存草稿（v4.18，LabSite Cloud） | 停止輸入 20 秒後自動存成草稿，版本紀錄同一輪只留一筆；外觀的修改不自動保存。發布後可按「回到上一版」讓公開網站回到發布前的樣子 |
| 並排預覽（v4.18） | 預覽可同時顯示電腦與手機尺寸（寬螢幕預設），兩邊都可以點選 |
| 頁面資訊 | `<title>` 與 description，同步更新 og／twitter 標籤 |
| 網站資料 | `js/data.js` 的 `SITE` 字串欄位（名稱、標語、主持人、聯絡方式），逐值原地替換 |
| 預覽 | 執行網站自己的 CSS 與腳本（header、footer、最新消息、照片都是真的），跳過純裝飾動畫 |
| 保存 | 逐頁寫回或全部寫回；未保存時關閉或離開會提醒。**寫回後請用 git 檢視變更再提交** |
| 復原 | 每頁獨立的復原／重做；同一欄位連續輸入合併為一步 |

寫回的檔案只在你改過的地方與原檔不同：換行格式（CRLF／LF）、多行標籤、`&` 未跳脫的屬性、自閉合的 SVG、無值屬性等都會還原。兩個實驗室網站共 42 頁經驗證，未修改直接寫回時與原檔逐字元相同。

GitHub 模式的注意事項：token 只存在瀏覽器的 localStorage；保存前會把每個檔案的 blob sha 與開啟時看到的比對，遠端已被別人改過就點名拒絕、什麼都不上傳；分支指標更新不使用 force，中途插進來的 commit 會讓提交失敗而不是被蓋掉。

尚未實作：多人協作、修改頁尾（在 `js/components.js`）、選單裡寫了註解或用變數組出來的網站（只能看不能改）、非 `<section>` 結構的頁面、私有儲存庫（OAuth 只要求 `public_repo`）。

網站要長什麼樣子才能被編輯（區塊、欄位、清單的判斷規則，以及存檔時哪些寫法會被原樣保留）見 [`docs/markup-convention.md`](docs/markup-convention.md)。

## 和其他工具的差別

| | LabSite Studio | Decap／Sveltia／Pages CMS | Silex／GrapesJS 類頁面建構器 | CloudCannon／Sitecake |
|---|---|---|---|---|
| 編輯對象 | **現成的靜態 HTML 原檔** | Markdown／YAML／JSON 內容檔，交給 SSG 產生 HTML | 建構器自己的專案格式，匯出時重寫整份 HTML | HTML，但要先加 `data-editable`／`sc-content` 之類的標記 |
| 需要設定檔或 schema | 不需要，靠結構判斷 | 需要（collections、fields） | 不需要，但網站得從建構器裡做 | 需要在 HTML 加標記與設定 |
| 存檔後的 git diff | 只有改到的節點；換行、引號、實體、SVG 寫法全部原樣 | 內容檔的 diff | 整頁重寫 | 依產品 |
| 後端 | 純前端 + 一支只換 token 的 Worker | 純前端 + OAuth proxy（Pages CMS 有資料庫） | 需伺服器 | 商業服務／PHP |
| 適合 | 已經有一個手寫或模板產生的靜態網站，想讓不會 git 的人改內容 | 新網站，內容與版型分離 | 從零開始視覺化建站 | 願意改造 HTML、可付費 |

一句話：**不需要 SSG、不需要 schema、直接開現成的 HTML 改內容，存回去的 git diff 只有你改的那幾行。**

## 範例模式（沿用 v2）

| 功能 | 行為 |
| --- | --- |
| 工作台 | 範例網站即時縮圖、建站路徑、快捷入口、最近草稿 |
| 範例編輯 | 主視覺、全站名稱、Email、主色、字體、圓角、間距、字級、兩種主視覺版型 |
| 四種區塊 | 主視覺、研究方向、最新消息、研究團隊；新增、排序、複製、隱藏、確認刪除 |
| 共用集合 | 新增、編輯、搜尋、排序、刪除；引用區塊同步 |
| 素材 | JPG/PNG/WebP、每張 2 MB、最多 8 張、替代文字 |
| 本機草稿 | **IndexedDB** 保存（v3 起），最近 15 份快照；舊版 localStorage 草稿會自動讀入，第一次保存後改存新位置 |
| 多分頁 | expectedRevision 檢查、Web Locks、BroadcastChannel 通知衝突 |
| 備份 | JSON 匯出／匯入（v1／v2）、自足 HTML 匯出 |
| 發布檢查 | 只做演練，不呼叫 GitHub、不宣稱上線 |

## v3 對效能與儲存的修正

- 歷史與髒污判斷改用結構比較（`domain/equal.js`），不再對整份文件 `JSON.stringify`。未變動的圖片字串以參照比較，成本為零。
- 草稿與快照改存 IndexedDB（`domain/db.js`），不受 localStorage 約 5 MB 上限限制。
- 真實網站模式的圖片不進文件，直接寫入網站 `assets/`，預覽用 blob URL。

## 程式結構

- `src/site/page.js`：真實頁面模型。解析、區塊操作、欄位擷取、寫回時還原原始格式。
- `src/site/source.js`：來源的共同介面與路徑解析（資料夾、開發伺服器、網址）。
- `src/site/github.js`：GitHub API 來源（trees／contents，sha 快取）、OAuth 登入的瀏覽器端、token 儲存。
- `worker/`：Cloudflare Worker，簽發並驗證 OAuth `state`，再做 code→token 交換；只接受白名單 origin，`redirect_uri` 也綁定 origin。`public/labsite.config.json` 填 client ID 與 Worker 網址。
- `.github/workflows/pages.yml`：測試、建置並部署到 GitHub Pages。
- `src/site/preview.js`：組出可執行的預覽文件，並注入點選回報的橋接腳本。
- `src/site/siteData.js`：`SITE` 設定的讀取與原地替換。
- `src/site/nav.js`：選單（`NAV_ITEMS`／`NAV`）的讀取與逐行改寫、新增頁面（以範本頁產生）、改名、網站地圖；`src/components/PagesPanel.jsx` 是「頁面與選單」分頁。
- `src/site/embeds.js`：YouTube／Google 地圖網址的辨識、白名單與區塊標記；`src/components/EmbedDialog.jsx` 是插入對話框。
- `src/hooks/useProject.js`：專案狀態、每頁歷史、保存、圖片寫入。
- `src/views/Project.jsx`、`src/components/SectionList.jsx`、`FieldInspector.jsx`（含項目清單）、`PairPanel.jsx`（中英對照）、`SitePreview.jsx`、`SiteDataPanel.jsx`、`ProjectOpen.jsx`：真實網站介面；`src/hooks/useDragReorder.js` 為共用拖拉邏輯。
- `vite.config.js`：開發伺服器的 `/__labsite/` 讀寫橋接（`vite dev` 與 `vite preview` 才有，不進建置）。
- `tests/browsers/`：Playwright 跨瀏覽器測試（不在 `npm test` 裡，見下方「驗證」）。
- `src/domain/`、`src/views/`（其餘）、`src/model.js`、`src/Site.jsx`：範例模式，同 v2。

## 驗證

執行 `npm test` 驗證模型、範本、HTML 編輯和雲端功能。可用 `node --test tests/academic.test.js tests/intake-review.test.js tests/release-safety.test.js` 單獨驗證學術資料及版本保護。未設定測試用 GitHub 帳號與網站副本時，會略過相應的整合測試。

先執行 `npm run build`，再用 `npm --prefix cloud run test:intake` 在本機打包兩個 Worker。Miniflare 會建立暫時 D1，透過實際的 Worker 程式檢查核對權限、過期請求、公開資料、發布與撤回。此指令不部署網站。

跨瀏覽器（第一次先執行 `npx playwright install chromium firefox webkit`）：

- `npm run test:academic-demo -- --only=chromium,pixel` 會從本機檔案開啟剛建置的離線試用頁，檢查編輯器三欄、直接改字、復原與重做、頁面與語言切換、招生與論文的即時預覽、模擬發布、撤回、核對日、重設及零外部網路請求。
- `npm run test:browsers` 會用記憶體內的 Cloudflare 模擬環境測試助理、老師和訪客三方的送審、版本衝突、發布、跨午夜提醒、撤回與多人登記核對，另在 Chromium、Firefox、WebKit（Safari 的引擎）與 iPad、iPhone 15、Pixel 8 模擬中，各自開啟 `templates/basic` 的副本，實際操作「直接打字 → 拖拉排序 → 插入地圖 → 保存（含全部保存）→ 新增頁面」，檢查寫回的檔案、畫面沒有左右溢出、沒有腳本錯誤。可加 `-- --only=webkit,iphone`、`--no-build`、`--shots=資料夾`。
- `npm run test:sites`：對兩個實驗室的公開網站（或 `--site=網址`）在同樣 6 種環境檢查首頁、成員頁與英文首頁：沒有腳本錯誤、沒有左右溢出、手機上選單按鈕能打開選單。
- 手機與平板是 Playwright 的模擬（螢幕尺寸、觸控、User-Agent），**不是真的 iOS Safari**；上線前仍要用實機看一次。`npm run test:e2e` 對真實 repo 跑 GitHub 提交流程（需設 `LABSITE_E2E_TOKEN` 與 `LABSITE_E2E_REPO`，否則略過）。`npm run build` 產出單一 HTML。實際瀏覽器操作、兩個實驗室網站 42 頁與 Greene Lab 模板 6 頁在 Chromium 的 round-trip 結果見 `VALIDATION.md`。

範例「知行研究室」為虛構示範內容。平台沒有保存任何 GitHub 憑證，除了管理者開啟的 AI 功能（使用時把正在編輯的那一頁文字送到 Anthropic 的 API）之外，不會把草稿或網站內容傳到外部服務；預覽中的最新消息與照片是網站自己的腳本向 Google 試算表／Drive 讀取的。

設計沿用 [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) 的原則（DESIGN_VARIANCE 4、MOTION_INTENSITY 2、VISUAL_DENSITY 5）。
