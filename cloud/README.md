# LabSite Cloud

老師可以從研究室平台進入自己的網站，使用相同 Access 身分、確認網站成員資格後編輯。也保留既有帳號登入。`ACCESS_AUD` 適用整個編輯器的 Access 驗證，`SSO_ACCESS_AUD` 適用 `/sso`。現有設定只啟用後者，API 仍須驗證登入和網站權限。API 的 Hono 已更新至 4.13.27，保留既有 Cloudflare 相容日期。

## 架構

```
老師的瀏覽器
   │  用 Email + 密碼登入（第一次用管理者給的登入連結）→ 90 天登入，有在用就自動延長
   ▼
labsite-studio-cloud  (Worker：編輯器 + /api)
   │        │
   │        └── D1  labsite   版本紀錄、成員、登入，以及檔案內容
   │                          （以 SHA-256 為名分塊存放，同內容只存一份；之後可改放 R2）
   │
   └── 發布後及每小時把最新草稿備份到私人 GitHub 儲存庫（選用）

訪客 ──► labsite-sites  (Worker：只讀，提供每個網站「已發布」的版本)
```

這是一個簡化版 git：

- **每次保存是一個版本（commit）**，記錄誰、何時、改了哪些檔、上一版是誰。
- 每個網站有 `draft` 和 `published` 兩個版本。儲存只更新草稿。老師發布前會看到固定版本的差異。發布時重新核對授權、兩個版本與內容完整性。別人改過、過期或失去授權時，保留目前線上版本，請重新整理再檢視。
- 還原以選定歷史內容建立新草稿。舊歷史與訪客看到的版本不變，發布還要另行確認。涉及已撤回的公開資料時，先依研究平台的最新狀態處理。
- **衝突保護**：保存時帶上每個檔案「開啟時的雜湊」，別人已經改過同一個檔就拒絕並點名；改不同檔案的人可以同時保存。

| 檔案 | 職責 |
|---|---|
| `src/repo.js` | 版本庫核心：blob、tree、commit、草稿指標的 compare-and-swap、發布、還原、成員 |
| `src/intake-review.js` | 從公開版本整理招生文字，登記每站最近一次核對 |
| `src/api.js` | 編輯器用的 API（Hono），每個請求先驗證登入、再檢查是否為該網站成員 |
| `src/auth.js` | 判斷登入者：Cloudflare Access 的 JWT（有設定時）或登入 cookie |
| `src/sessions.js` | 邀請連結與登入狀態，只存 SHA-256 |
| `src/blobs.js` | 檔案內容存放：有 R2 綁定用 R2，否則存 D1 分塊 |
| `scripts/invite.js` | 從指令列產生第一位管理者的登入連結 |
| `src/sites.js` | 公開網站：依網址找到網站，回應已發布版本的檔案 |
| `src/github.js` | 從 GitHub 匯入（一次下載 tarball）與發布後備份 |
| `migrations/` | D1 資料表 |
| `src/platform.js` | 研究平台整合：服務綁定取資料、預覽與同步、每小時的同步、`/sso` 登入 |
| `dev/` | 不需要 workerd 的本機模擬（Node 內建 SQLite + 資料夾） |

## 本機開發

```bash
npm ci && npm --prefix cloud ci
npm run build                 # 產生 ../dist（編輯器）
npm --prefix cloud run dev:node
```

- 編輯器：<http://127.0.0.1:8787>，以 `.dev.vars` 的 `DEV_USER_EMAIL` 身分登入（只在 localhost 有效）。
- 公開網站：<http://127.0.0.1:8788/<代稱>/>
- 資料存在 `cloud/.wrangler/node-dev/`，刪掉就重來。
- 想用 Cloudflare 官方的 `wrangler dev` 也可以（`npm --prefix cloud run dev`），但 Windows 需要較新版的 Microsoft Visual C++ 可轉散發套件。

`cloud/.dev.vars`（不進 git）：

```
DEV_AUTH=on
DEV_USER_EMAIL=you@example.com
SITE_URL_TEMPLATE=http://127.0.0.1:8788/{slug}/
```

測試在專案根目錄跑 `npm test`，`tests/cloud.test.js` 用 Node 內建 SQLite 執行真正的 migration 與 Worker 程式。

根目錄與 `cloud/` 都跑過 `npm ci` 後，於根目錄執行 `npm audit` 和 `npm --prefix cloud audit` 檢查建置工具。關閉 GitHub 真實寫入測試所用的 `LABSITE_E2E_REPO` 和 `LABSITE_E2E_TOKEN` 後，`npm test` 即可驗證編輯器、雲端 API、平台橋接及還原。另可執行 `CHROMIUM_PATH=/usr/bin/chromium npm run test:browsers -- --only=chromium,pixel` 以本機 Chromium 和拋棄式網站副本模擬老師操作，其他瀏覽器仍使用 Playwright 安裝的版本。

## 部署

目前上線中：

| | 網址 |
|---|---|
| 編輯器 | <https://labsite-studio-cloud.shiftguard-navicare.workers.dev> |
| 公開網站 | `https://labsite-sites.shiftguard-navicare.workers.dev/<代稱>/` |

檔案內容存在 D1（以 base64 分塊）。

### 更新程式：推到 `main` 就自動部署

`.github/workflows/deploy-cloud.yml` 在每次推到 `main` 時跑測試、套用新的 D1 migration、部署兩個 Worker，不需要在自己的電腦裝 Node 或 wrangler。只要設定一次：

1. Cloudflare 儀表板 → 右上角頭像 → **My Profile** → **API Tokens** → **Create Token** → 選 **Edit Cloudflare Workers** 範本，在 Permissions 再加一列 **Account → D1 → Edit** → 建立後複製 token。
2. GitHub `labsite-studio` → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**：名稱 `CLOUDFLARE_API_TOKEN`，貼上 token。（token 看得到不只一個 Cloudflare 帳號時，再加 `CLOUDFLARE_ACCOUNT_ID`，在儀表板 Workers & Pages 右側可以找到。）
3. **Actions** → **Deploy LabSite Cloud to Cloudflare** → **Run workflow** 部署一次。

工作流程會先做測試和建置，這兩步不需要部署憑證。未設定 token 時，部署步驟明確顯示失敗，不變更資料庫或 Worker。若要手動部署，使用以下指令。

```bash
npm --prefix cloud run migrate:remote           # 有新的 migrations/*.sql 時
npm --prefix cloud run deploy                   # 建置編輯器並部署兩個 Worker
```

### 登入：邀請連結與密碼

- 第一位管理者用指令產生連結：`npm --prefix cloud run invite -- 你的Email`。
- 之後管理者在編輯器裡產生：網站卡片的「成員」每位老師旁有「登入連結」，或用「產生登入連結」卡片給任意 Email。
- 連結只能用一次、14 天內有效；登入後 90 天內不用再登入，有在用就自動延長。資料庫只存連結與登入狀態的 SHA-256。
- 用連結登入後可以設定密碼，之後在登入頁用 Email + 密碼登入。
- 管理者名單在 `wrangler.api.toml` 的 `ADMIN_EMAILS`。

### 匯入網站、加入老師

管理者登入後，在「從 GitHub 匯入網站」輸入 `bobyu89/sung-lab-website` 等。在網站卡片的「成員」加入老師的 Email，再按「產生登入連結」把連結傳給老師；老師第一次登入後按右上角「設定密碼」，之後就用 Email 和密碼登入。

### GitHub 私有備份

**最新草稿可能含未發布的姓名、照片和修改。** 備份目的地要是私有、關閉 GitHub Pages 且允許寫入的儲存庫。先檢查目的地的協作者和工作流程，避免把備份再部署到別處。從範本建立的站使用 `BACKUP_REPO` 的 `sites/<slug>/`。本專案的 `wrangler.api.toml` 已設 `BACKUP_SHARED_ONLY = "true"`，GitHub 匯入站也使用共用私人目的地，不回寫來源庫。更新前先核對所有站的管理人與私人庫權限。若缺少儲存庫或權限，請先補齊再重新驗證。

建立 fine-grained token，限制在實際需要備份的儲存庫，開啟 Contents 讀寫。建議使用 Worker 祕密 `GITHUB_BACKUP_TOKEN`，已設定時會優先使用它。也可透過平台設定管理。不要將 token 寫入 Git、試算表或聊天室。

```bash
npx --prefix cloud wrangler secret put GITHUB_BACKUP_TOKEN -c cloud/wrangler.api.toml
```

先套用 `0011_backup_destination.sql`。過往成功狀態改列待核對，匯入和備份分開計算。排程在版本或目的地改變時重新核對，超過 24 小時也會重新檢查。備份按批處理，單次最多上傳 40 個新檔案，後續可接續。完成時會核對 Git tree 和分支版本。若管理的內容被直接修改、目的地權限改變或缺少原檔，先保留原分支，在管理畫面核對原因。請勿強制推送。沒有備份 token 時仍能發布，維護者需另存 ZIP。

管理者可在「平台設定」驗證備份。權杖測試會嘗試建立 Git blob，請使用已核准的私人目的地。GitHub 有回傳到期標頭時會顯示日期。未顯示請到 Developer settings → Fine-grained tokens 查詢。CI 的 `CLOUDFLARE_API_TOKEN` 另到 Cloudflare 的 API Tokens 核對。記錄期限、持有人和最後核對日，輪替後確認下一次實際備份的版本。

### （選用）AI 助手與 AI 外觀

- **AI 助手**：老師在編輯畫面右上角用一句話寫想怎麼改，Claude（`claude-opus-5-5`）回覆提案卡片（修改文字、新增最新消息、修改研究室資料、新增論文），老師按「套用」才會改；助手不會發布。伺服器只轉送並清理提案（`cloud/src/ai.js` 的 `aiAssist`），不改任何檔案。
- **AI 外觀**：在「外觀」用一句話描述想要的感覺，產生 3 組配色與字體；每一組都修正到 WCAG AA 對比才回傳。

兩者共用一把 Anthropic API 金鑰、每個網站每天的次數上限（預設 20）與各網站的開關，每次使用都記在 `events` 表。

**放金鑰**：管理者登入後，在「我的網站」下方的「管理者 › 平台設定」貼上金鑰（到 <https://console.anthropic.com/settings/keys> 建立）。儲存前會先測試連線；儲存後頁面只顯示最後 4 碼。金鑰存在 D1 的 `settings` 表（明文），只有 Worker 呼叫 API 時讀取，任何 API 回應都不含金鑰。想把金鑰放在 Cloudflare 而不是資料庫，可以改設 secret，它會優先於頁面上的設定：

```bash
npx --prefix cloud wrangler secret put ANTHROPIC_API_KEY -c cloud/wrangler.api.toml
```

沒有金鑰時，編輯器不顯示這兩個功能。本機想試介面但沒有金鑰：`npm --prefix cloud run dev:node:ai-mock` 會回傳固定的模擬回應，不呼叫 API；加上 `-- --no-key` 則從沒有金鑰的狀態開始，用來試「平台設定」頁（任何 `sk-ant-…` 格式的字串都會通過模擬的連線測試）。

### 招生資訊核對

已登入的網站成員可用 `GET /api/sites/:id/intake-review` 讀取公開版已標記的招生文字、位置與最近一次核對。使用有招生報名表功能的方案時，老師還可看到報名表開關和設定頁面。回應不含報名紀錄。未發布的站點沒有公開招生內容。

老師以 `PUT /api/sites/:id/intake-review` 登記。請帶上讀取時的 `published`、上次紀錄的 `previous` 識別碼（首次為 `null`）、`source` 和 `nextDate`。依據可選 `principal`、`meeting`、`department` 或 `guide`。下次核對日使用台北日期的 `YYYY-MM-DD`，須晚於今天，空字串代表不設定。逾期或不一致的招生欄位要先修正並發布。若版本、權限或前一筆核對已變更，須重新讀取再確認。

只在既有 D1 的 `settings` 存一筆 `intake-review:<siteId>`。核對人由伺服器依登入帳號填入。寫入時會驗證公開 HTML，並將指向公開版本的 `intake_review` 事件一同寫進 `events`。核對不產生網站版本，不寄通知，也不調整發布排程或報名表設定。編輯器與 API Worker 須一起更新，不需新資料表。

在專案根目錄先執行 `npm run build` 再執行 `npm --prefix cloud run test:intake`。測試用 Wrangler 的 `--dry-run` 打包兩個 Worker，Miniflare 在本機套用資料庫結構、載入範本並驗證版本及訪客看到的 HTML，結束後清除暫存資料。現有的開發與正式資料庫都不受影響。

### 自動保存

雲端網站的修改在停止輸入 20 秒後（或分頁切到背景時）自動存成草稿，版本紀錄標「自動保存」。同一人兩小時內連續的自動保存只留一筆（新的取代舊的，`commits.auto_since`）；已發布、已備份到 GitHub 的版本不會被取代。外觀的修改不自動保存。被取代版本的檔案內容目前不會回收。

### （選用）改用 R2 存檔案

網站變多、圖片變大時再做：在儀表板啟用 R2，`npx wrangler r2 bucket create labsite-blobs`，把兩個 `wrangler.*.toml` 裡註解掉的 `r2_buckets` 打開。新上傳的檔案會進 R2；舊檔案要先複製過去。

### （選用）改用 Cloudflare Access 的 Email 驗證碼

老師人數變多、想要更強的登入時：Workers & Pages → `labsite-studio-cloud` → Settings → Domains & Routes → `workers.dev` 那一列按 **Enable Cloudflare Access**，在允許名單填 Email，把視窗中的 POLICY_AUD 與 TEAM_DOMAIN 填進 `wrangler.api.toml` 的 `ACCESS_AUD`、`ACCESS_TEAM_DOMAIN` 再部署。邀請連結仍可同時使用。

### 舊相簿的 Google Drive API 金鑰

舊網站及歷史版的活動照片搬移程式曾含 Drive API 金鑰。新版比對來源檔的 SHA-256 和指定欄位，無須保存這把金鑰。刪除程式裡的值不會撤銷舊憑證。請管理者在 Google Cloud 的「API 和服務 → 憑證」核對用途、限制、近期用量與仍使用它的舊站。仍有相依服務時先替換，然後撤銷舊金鑰。另檢查仍在線上的舊部署與歷史版本，避免還原舊相簿程式。不要把值寫進文件、議題或記錄檔。

## 研究平台整合（v4.33）

> LabSite 這一側的版本紀錄是 v4.48（見 `VALIDATION.md`）；這一節的名稱照研究平台那一側的約定。

老師在研究室平台（另一個 Worker `lab-platform`，同一個 Cloudflare 帳號、Cloudflare Access 團隊 `solitary-fog-b0ae.cloudflareaccess.com`）改一次，公開網站就跟著改：論文、學生（只有同意公開的，由研究平台篩選）、老師的個人資料。程式在 `src/platform.js`（雲端）與 `../src/site/platformSync.js`（把資料變成頁面上的修改）。

**資料怎麼來**：服務綁定 RPC，沒有密碼、沒有公開網址。`wrangler.api.toml`：

```toml
[[services]]
binding = "LAB_PLATFORM"
service = "lab-platform"
entrypoint = "LabSiteBridge"
```

呼叫 `await env.LAB_PLATFORM.siteData(老師的研究平台 Email)`，回 `SiteData`（版本 1，欄位見 `platformSync.js` 的 `cleanSiteData`）或 `null`（不是研究平台上的在職老師）。沒有這個綁定時（本機、其他部署）整個功能不出現，其他照常。本機試用：`npm --prefix cloud run dev:node:platform`（`dev/platformFake.js` 回範例資料）。

**哪個網站是誰的**：管理者在「平台設定 › 研究平台」替每個網站填老師在研究平台用的 Email（存在 D1 `settings` 的 `platform:<網站 id>`），按「測試連線」會顯示研究平台有幾篇論文、幾位目前成員、幾位畢業成員。沒填的網站完全不會被動到。

**同步做什麼**

| 項目 | 自動 | 只提示 |
|---|---|---|
| 論文 | 網站上沒有的（先比 DOI，再比正規化的標題）照網站原本的格式加到對的清單：期刊／研討會、中文論文進中文清單，中文頁和英文頁各一次，新的在前、編號重排。網站的論文清單由資料檔產生時（`data/*.json`，例如賀老師的 `data/nstc.json`）改資料檔，中英文頁共用。同步加過的論文在研究平台改了會跟著更新（對照表 `platform-map:<網站 id>`）；老師自己的舊論文永遠不刪；同步加過、老師自己刪掉的不會再放回去。 | 書籍、專章等網站沒有對應清單的；找不到合適清單的。 |
| 成員 | 目前成員加進成員清單（依博士／碩士等標題選清單，複製一張既有的卡片，只留名字、身分、研究方向，照片換成首字）；畢業成員放進「畢業成員」清單（網站有的話）。**學生取消同意公開時**，同步加過的這個人會從草稿移除，**而且同時從公開網站移除**：見下方。 | 網站沒有畢業成員清單時的畢業生；老師自己手動加、後來不在研究平台上的人（同步不刪，只提醒老師確認）。 |
| 主持人資料 | 簡介、學歷、經歷、專長、聯絡方式：頁面上在老師名字旁、有這些標題（簡介／學歷／經歷／現職與經歷／專長／聯絡方式…）的區塊，整段換成研究平台的內容。第一次要老師在編輯器按「從研究平台同步」看過並確認，之後研究平台改了，每小時的檢查才會自動更新。 | 網站上找不到位置的部分：存進研究室檔案（`lab:<網站 id>` 的 `teacher`，AI 助手寫東西時會參考），並在同步紀錄提示。 |

**什麼時候同步**

- 編輯器：「從研究平台同步」（開始畫面、左側「資料」）。先「看看會改什麼」（逐頁顯示改前／改後），確認後「存成一個版本」，和平常一樣按「發布」才公開。只有老師可以按；學生可以看。
- 每小時（既有的 `17 * * * *` 排程）：有變更就存一個「研究平台同步」版本。網站原本沒有其他還沒發布的修改時直接發布；有的話不發布，老師的網站卡片、開始畫面與編輯器上方會顯示「研究平台有 n 項更新待發布」。研究平台的資料和上次完整套用時一樣，就不讀頁面、不存版本（可以一直重跑）。
- 學生取消公開同意或成果不再符合公開資格時，同步程式移除可確認由平台新增的項目。仍有私人草稿時，另從已發布版本建立只處理撤回的版本，並同步更新草稿。舊預覽連結會失效。網站手寫內容與無法確定來源的同名項目，請由老師另行核對。過去已下載或另存的內容無法回收。
- 各語言頁面分開記錄自動加入的項目。改名或更正書目後，撤回也會比對舊公開版。重複或經手動改寫且無法辨認的項目留待老師核對。有疑義時，含有撤回資料的版本不能發布或對外預覽。
- 管理者先在「平台設定 → 研究平台」測試連線，核對老師姓名和筆數才儲存。更換或解除對應時，確認原本的老師與網站。系統會分別從草稿和公開版移除能辨認的自動成員與成果，並停用預覽。其他草稿不會一起發布。手動內容、老師簡介、站外複本及網站成員的編輯權限需另行核對。當服務綁定中斷時，仍可由網站端解除對應，原平台可能收不到最後一筆斷線回執。
- 同一站的排程同步、手動同步和變更對應不會同時執行。若有作業正在處理，稍後重新整理再試。異常中斷留下的鎖逾 20 分鐘會釋放。
- 完整性檢查會核對平台的成員與論文筆數。資料不完整或平台暫時失敗時不會解讀成整批撤回。編輯器的同步紀錄和最後執行狀態可供查核。
- 新版平台另提供 `LabSiteBridge.reportSync`，只回傳網站編號、處理來源、結果與統計數量。回執不能寫入論文、姓名、通知內文或密碼。請先更新研究平台，再切換 LabSite，確認研究平台「研究室網站」顯示同步和備份結果。連不上時請同時查兩端的狀態。

**用研究平台登入（`GET /sso`）**：Cloudflare Access 只保護編輯器的 `/sso` 這一個路徑，和研究平台同一個 Access 團隊，所以老師已經登入研究平台時會直接通過。LabSite 自己驗證 `Cf-Access-Jwt-Assertion`（團隊 `ACCESS_TEAM_DOMAIN`、對象 `SSO_ACCESS_AUD`；原本保護整個網域的 `ACCESS_AUD` 不變、仍是空的），是 LabSite 已經認得的人（管理者、某個網站的成員、受邀建站的老師）就登入（`sessions.via = 'sso'`），再轉到 `?next=` 指定的本站路徑（只接受 `/` 開頭的本站路徑，其他一律回首頁）；不認得的人看到「這個 email（…）還沒有 LabSite 網站的權限，請管理者在 LabSite 加入你。」。兩個設定任一個是空的就一律拒絕。Email＋密碼與登入連結照舊可用。研究平台的「研究室網站」按鈕連到 `https://labsite-studio-cloud.shiftguard-navicare.workers.dev/sso?next=/`（要直接進某個網站：`next=/%3Fedit%3D<網站代稱>`）。

**管理者要做一次的設定**

1. Cloudflare 儀表板 → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**：網域 `labsite-studio-cloud.shiftguard-navicare.workers.dev`，**路徑 `sso`**（只保護 `/sso`，編輯器其他路徑不受影響）。Policy：Allow，Include 選 Access 群組「研究室平台成員（自動同步）」，再加上其他用 LabSite 的老師的 Email。存好後複製這個 application 的 **Application Audience (AUD) Tag**。
2. Worker 變數（不是密碼，不用 secret）：`ACCESS_TEAM_DOMAIN = "solitary-fog-b0ae.cloudflareaccess.com"`（已經寫在 `wrangler.api.toml`）、`SSO_ACCESS_AUD = "<第 1 步的 AUD>"`。請寫進 `cloud/wrangler.api.toml` 的 `[vars]` 再推到 `main`：自動部署會用檔案裡的變數取代儀表板上設定的值，只在儀表板改會在下次部署被清掉。
3. 部署順序：**先部署 `lab-platform`**（要已經匯出 `LabSiteBridge` 進入點），**再部署 LabSite**（推到 `main`）。LabSite 的設定裡有指向 `lab-platform` 的服務綁定，對方還不存在時 LabSite 的部署預期會失敗；對方存在但還沒有 `LabSiteBridge` 時，預期部署會成功、同步時記錄「研究平台回應錯誤」（這兩種情況都沒有實際試過）。
4. LabSite 用管理者登入 → 「平台設定」→「研究平台」：每個網站填老師在研究平台用的 Email，按「測試連線」確認數字對，再按「儲存」。然後請老師打開編輯器按一次「從研究平台同步」，看過改了什麼後存成版本並發布（主持人資料要這一次確認後，之後才會自動更新）。

### （之後）自訂網域

買了網域並加到 Cloudflare 後：

- 編輯器：給 `labsite-studio-cloud` 加一個自訂網域（例如 `studio.你的網域`）。
- 公開網站：`wrangler.sites.toml` 設 `SITE_DOMAIN = "你的網域"`，加路由 `*.你的網域/*`，每個實驗室就是 `<代稱>.你的網域`。
- `wrangler.api.toml` 的 `SITE_URL_TEMPLATE` 改成 `https://{slug}.你的網域/`；`scripts/invite.js` 的預設網址也一起改。

## 費用（試用規模）

| 項目 | 免費額度 | 兩個網站的用量 |
|---|---|---|
| Workers | 每天 10 萬次請求 | 遠低於 |
| D1 儲存 | 5 GB | 兩站約 3 MB，加上歷史版本 |
| D1 寫入 | 每天 10 萬列 | 匯入一個網站約 110 列，一次保存約 5 列 |
| D1 讀取 | 每天 500 萬列 | 每個公開頁面約 4 列 |

## 發布與還原驗收

1. 更新後先重新整理所有編輯器分頁。開兩個測試分頁。甲儲存一段文字並開啟發布確認，乙更新同一站。甲按發布時應看到版本改變的提示，訪客仍看到原頁。乙核對差異、發布後，重新整理訪客頁確認。
2. 排程使用台灣時間，核准的是當下這一版。排程到期時若老師的權限、草稿或公開版本改變，請查閱提示並重新核准。舊版排程缺少預期版本，須重新建立。用訊息操作的預覽固定在單一版本，有效 30 分鐘。若夾有其他待發布內容，請回編輯器一起檢視。
3. 在「版本紀錄」下載整站 ZIP，按「檢查備份」在本機核對 ZIP，瀏覽器僅向雲端讀取版本資料。檢查成功後按「另存核對單」，把 JSON 存在另一個有權限管制的位置。核對單記錄網站代稱、版本和內容雜湊，沒有數位簽章，必須另外保護。相同雲端版本仍在時可還原為新草稿。確認訪客頁完全不變，核對後才另行決定是否發布。
4. 雲端無對應版本時，保留原 ZIP。用 Node 24 在專案根目錄執行下列命令，指定尚未存在且位於受保護目錄下的新資料夾。只支援新版 LabSite 產生、未重新壓縮的 ZIP，每個檔案最多 64 MiB。比對另外保存的 SHA-256 後才信任來源。不要直接執行解出的 HTML 或程式碼。

```sh
npm run backup:verify -- site.zip
npm run backup:verify -- site.zip --tree "$TRUSTED_TREE_SHA256" --extract ../private-recovery/site-copy
npm run backup:verify -- site.zip --receipt receipt.json --recover ../private-recovery/drill01
```

5. `--recover` 只在全新資料夾建立一份離線 SQLite 私人草稿。須指定從可信管道取得的 `--receipt` 或 `--tree`，會重讀每個檔案並執行完整性與外鍵檢查。成功會產生 `labsite.sqlite` 和 `recovery.json`，只有 `incomplete.sqlite` 代表演練未完成。這是獨立測試資料庫，不含原本的網域、登入、發布權、表單、排程或同步設定。先核對目前的公開同意和已下架的內容。勿將其中資料庫直接匯入現有正式站。
6. ZIP 僅含該版本的網站檔案。完整災難復原還需 D1 的版本與授權紀錄，以及 R2 的原始物件。先在隔離環境確認 D1 可回溯範圍、物件和版本雜湊，核對停用的帳號、撤銷的預覽連結與公開同意，才重新啟用排程或接回公開網域。不要直接對線上 D1 執行時間回溯。

### 編輯器 API 相容性

從 `GET /api/sites/:id/pending` 取得 `expected`（`draft`、`published`），顯示同一版本的預覽與差異。發布、還原、送審或預約發布時，原樣傳回 `expected`。發布的 `commit` 必須是當時核對的草稿。還原的 `commit` 是使用者選定的歷史版本。退回審核時附 `review` 識別碼，取消排程的 DELETE 本文附 `schedule` 識別碼。舊資料分別以 `at`、`setAt` 辨識。收到 409 時保留本地修改，重新讀取版本和差異後請使用者再次確認，不要在背景代為核准。
