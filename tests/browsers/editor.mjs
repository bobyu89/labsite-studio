// The editor's main flows in Chromium, Firefox, WebKit and phone/tablet
// emulation: open a site, type in the preview, drag a section, add a map,
// save, and create a page. The built editor (dist/, what Pages serves) runs
// under `vite preview` on port 4188; each target edits a fresh copy of
// templates/basic through the /__labsite/ bridge.
//
//   npm run test:browsers                 build, then every target
//   npm run test:browsers -- --only=webkit,iphone --no-build
//   npm run test:browsers -- --shots=DIR  also save a screenshot per target
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { build } from "vite";
import { pickTargets, overflow, report, stepper, until } from "./targets.js";
import { academicCloudFlow } from "./academic-cloud.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PORT = 4188; // not 4190: browsers refuse that port (sieve)
const work = fs.mkdtempSync(path.join(os.tmpdir(), "labsite-browsers-"));
const site = path.join(work, "basic");
const shots = process.argv.find((a) => a.startsWith("--shots="))?.slice(8);
const read = (p) => fs.readFileSync(path.join(site, p), "utf8");
const exists = (p) => fs.existsSync(path.join(site, p));

function freshSite() {
  fs.rmSync(site, { recursive: true, force: true });
  fs.cpSync(path.join(ROOT, "templates/basic"), site, { recursive: true });
}

freshSite();
if (!process.argv.includes("--no-build")) await build({ root: ROOT, configFile: path.join(ROOT, "vite.config.js"), logLevel: "warn" });
// A separate process: with the server inside this one, Firefox and WebKit
// page loads stall or restart.
const server = spawn(
  process.execPath,
  [path.join(ROOT, "node_modules/vite/bin/vite.js"), "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
  { cwd: ROOT, env: { ...process.env, LABSITE_SITE_DIR: site }, stdio: "ignore" },
);
await until(() => fetch(`http://127.0.0.1:${PORT}/__labsite/info`).then((r) => r.ok), { timeout: 30000, message: "預覽伺服器沒有啟動" });

const rows = [];
try {
  for (const t of pickTargets(process.argv)) rows.push(await run(t));
} finally {
  server.kill();
  fs.rmSync(work, { recursive: true, force: true });
}
process.exitCode = report(rows) ? 1 : 0;

async function run(t) {
  freshSite();
  const record = { target: t.name, ok: true, steps: [] };
  const step = stepper(record);
  const executablePath = t.type.name() === "chromium" ? process.env.CHROMIUM_PATH : undefined;
  const browser = await t.type.launch({ executablePath });
  const context = await browser.newContext(t.context);
  // The synthetic editor flow has no reason to visit a real lab site or send analytics.
  await context.route(/^https?:/, (route) => new URL(route.request().url()).origin === `http://127.0.0.1:${PORT}`
    ? route.continue() : route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.split("\n")[0]));
  const press = (locator) => (t.touch ? locator.tap() : locator.click());
  const preview = page.frameLocator('iframe[title="真實網站預覽"]');
  const sectionTitles = () => page.locator(".section-list .section-title").allTextContents();
  const fieldHas = (text) =>
    page.evaluate((v) => [...document.querySelectorAll(".inspector input, .inspector textarea")].some((e) => e.value === v), text);

  await step("打開編輯器並開啟網站", async () => {
    await page.goto(`http://127.0.0.1:${PORT}/`);
    const nav = page.locator("nav .nav-item", { hasText: "真實網站" });
    await nav.waitFor({ state: "attached" });
    // Phones: the sidebar slides in from the menu button.
    const menu = page.getByRole("button", { name: "開啟導覽" });
    if (await menu.isVisible()) {
      await press(menu);
      await page.waitForTimeout(400);
    }
    await press(nav);
    await press(page.getByRole("button", { name: "開啟 basic" }));
    await preview.locator("h1.directory__title[data-ls-text]").waitFor({ timeout: 15000 });
  });

  await step("快速切換頁面，較慢的回應不會蓋掉最後選擇", async () => {
    const slow = "**/__labsite/file/research.html";
    const tree = page.locator(".studio-left");
    const pick = (name) => press(tree.locator('button[title="' + name + '"]'));
    const path = page.locator(".studio-page span");
    let pending;
    await page.route(slow, (route) => { pending = route; }, { times: 1 });
    await pick("research.html");
    await until(() => !!pending, { message: "沒有收到研究方向頁的讀取請求" });
    try {
      // An uncached navigation, then an immediate return to the cached page.
      await pick("members.html");
      await until(async () => (await path.innerText()) === "members.html", { message: "無法切到成員頁" });
      await pick("index.html");
      await preview.locator("h1.directory__title[data-ls-text]").waitFor();
    } finally {
      await pending.fulfill({ contentType: "text/html", body: read("research.html") });
    }
    await page.waitForTimeout(300);
    if ((await path.innerText()) !== "index.html" || !(await preview.locator("h1.directory__title").isVisible()))
      throw new Error("過期的研究方向頁覆蓋了首頁");
  });

  const center = page.locator(".academics");
  const button = (name, root = center) => root.getByRole("button", { name, exact: true });
  const saveAll = page.locator(".studio-bar").getByRole("button", { name: /^保存/ });
  const openCenter = async () => {
    await press(button("學術資料中心", page));
    await center.getByText("本期招生", { exact: true }).waitFor();
  };
  const review = async (count) => {
    await press(button("預覽變更"));
    await center.getByText(count, { exact: true }).waitFor();
    if (await center.evaluate((el) => el.scrollWidth > el.clientWidth + 2)) throw new Error("核對內容左右溢出");
  };

  await step("學術資料中心核對 12 處招生文字，返回並整批復原", async () => {
    await openCenter();
    await press(button("依狀態產生中英文"));
    await center.getByLabel("西元學年度（選填）").fill("2027");
    await center.getByLabel("碩士班").selectOption("open");
    await review("核對 10 頁，共 12 處變更");
    await press(button("訪客預覽"));
    const dialog = page.getByRole("dialog");
    const mark = page.frameLocator('iframe[title="訪客頁面預覽"]').locator("[data-ls-review]");
    const checkView = async (text, width) => {
      await mark.filter({ hasText: text }).waitFor();
      await until(() => mark.evaluate((el, wanted) => {
        const rect = el.getBoundingClientRect();
        const color = getComputedStyle(document.documentElement).getPropertyValue("--zone-join").trim();
        return color === "#8e2a5e" && innerWidth === wanted && rect.top >= 0 && rect.bottom <= innerHeight;
      }, width), { message: "訪客預覽的樣式、尺寸或定位有誤" });
      const rect = await dialog.boundingBox();
      if (!rect || rect.x < -1 || rect.x + rect.width > page.viewportSize().width + 1) throw new Error("預覽超出螢幕");
    };
    await checkView("碩士班招收中", 390);
    await press(button("切換英文"));
    await checkView("Master’s: open", 390);
    await press(button("修改前"));
    await checkView("Contact the lab for current openings.", 390);
    await press(button("電腦"));
    await checkView("Contact the lab for current openings.", 1200);
    await press(button("返回核對"));
    await press(button("返回編輯"));
    if (await center.getByLabel("西元學年度（選填）").inputValue() !== "2027") throw new Error("返回時遺失尚未套用的欄位");
    await review("核對 10 頁，共 12 處變更");
    await press(button("確認套用到草稿"));
    await center.getByText("已更新 10 頁草稿").waitFor();
    await press(button("復原這次修改"));
    await center.waitFor({ state: "hidden" });
    await until(() => saveAll.isDisabled(), { message: "仍有未復原的草稿" });
    await openCenter();
    if (await center.getByLabel("中文招生說明").inputValue() !== "本期招生資訊請向研究室確認。") throw new Error("招生內容沒有還原");
  });

  await step("新增一篇論文，核對中英頁，保存後重新搜尋", async () => {
    await press(button("論文成果"));
    await press(center.locator(".ac-row").first());
    await press(button("只編輯英文頁"));
    if (await center.getByLabel("中文頁標題").count()) throw new Error("不應編輯中文頁");
    await press(button("回到清單"));
    await press(button("新增論文"));
    for (const [name, value] of [
      ["發表年份", "2027"], ["作者（依發表順序）", "Chen Y"], ["DOI 或全文網址（選填）", "10.1234/test.2027"],
      ["中文頁標題", "居家照護成效"], ["中文頁期刊或出處", "測試期刊"],
      ["英文頁標題", "Home care outcomes"], ["英文頁期刊或出處", "Test journal"],
    ]) await center.getByLabel(name).fill(value);
    await review("核對 2 頁，共 2 處變更");
    await press(button("確認套用到草稿"));
    await press(button("回到編輯器"));
    await press(saveAll);
    await until(() => read("publications.html").includes("居家照護成效") && read("en/publications.html").includes("Home care outcomes"), {
      message: "論文未寫回兩個頁面",
    });
    await until(() => saveAll.isDisabled(), { message: "未保存所有變更" });
    await openCenter();
    await press(button("論文成果"));
    await center.getByLabel("搜尋論文成果").fill("10.1234/test.2027");
    await press(center.locator(".ac-row"));
    if (await center.getByLabel("中文頁標題").inputValue() !== "居家照護成效") throw new Error("無法讀回論文");
    await press(button("關閉", page.getByRole("dialog")));
    await center.waitFor({ state: "hidden" });
  });

  await step("在預覽裡直接打字改標題", async () => {
    const h1 = preview.locator("h1.directory__title");
    const original = await h1.innerText();
    await press(h1);
    await until(() => h1.evaluate((el) => el.isContentEditable), { message: "標題沒有變成可輸入" });
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("實證護理");
    await until(() => fieldHas("實證護理"), { message: "停頓後尚未更新標題" });
    await page.keyboard.type("研究室");
    await page.keyboard.press("Enter");
    await until(() => h1.evaluate((el) => !el.isContentEditable), { message: "按 Enter 沒有結束輸入" });
    await until(() => fieldHas("實證護理研究室"), { message: "標題欄位沒有跟著更新" });
    const shown = (await h1.textContent()).trim();
    if (shown !== "實證護理研究室") throw new Error("預覽顯示「" + shown + "」");
    await press(button("復原", page.locator(".studio-bar")));
    await until(async () => await h1.innerText() === original && await fieldHas(original), { message: "復原後預覽與欄位不同步" });
    await press(button("重做", page.locator(".studio-bar")));
    await until(async () => await h1.innerText() === shown && await fieldHas(shown), { message: "重做後預覽與欄位不同步" });
  });

  await step(t.touch ? "用手指拖曳區塊排序" : "用滑鼠拖曳區塊排序", async () => {
    const before = await sectionTitles();
    const handle = page.locator(".section-list .drag-handle").nth(1);
    const target = page.locator(".section-list [data-row]").nth(2);
    await target.scrollIntoViewIfNeeded();
    await handle.scrollIntoViewIfNeeded();
    const a = await handle.boundingBox();
    const b = await target.boundingBox();
    const from = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
    const to = { x: from.x, y: b.y + b.height * 0.85 };
    if (!t.touch) {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 10 });
      await page.mouse.up();
    } else if (t.type.name() === "chromium") {
      const cdp = await context.newCDPSession(page);
      const touch = (type, p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
      await touch("touchStart", from);
      for (let i = 1; i <= 10; i++) await touch("touchMove", { x: from.x, y: from.y + ((to.y - from.y) * i) / 10 });
      await touch("touchEnd");
      // After synthetic CDP touches Chromium drops the click of the next tap
      // (also after dragging plain text, so not the editor): tap plain text.
      await page.locator(".canvas-caption").tap();
    } else {
      // WebKit has no touch-move API in Playwright: use the 下移 button.
      await press(page.locator(".section-list .section-pick").nth(1));
      await press(page.locator(".section-list .section-actions").getByRole("button", { name: "下移" }));
    }
    const want = [before[0], before[2], before[1], ...before.slice(3)];
    await until(async () => JSON.stringify(await sectionTitles()) === JSON.stringify(want), {
      message: "順序沒有改變：" + before.join("、"),
    });
    return t.touch && t.type.name() !== "chromium" ? "WebKit 無法模擬手指拖曳，改按「下移」" : "";
  });

  await step("加入 Google 地圖區塊", async () => {
    const before = (await sectionTitles()).length;
    await press(page.getByRole("button", { name: "＋ 影片／地圖" }));
    const dialog = page.getByRole("dialog");
    await press(dialog.getByRole("radio", { name: "Google 地圖" }));
    await dialog.getByLabel("地圖網址、嵌入程式碼或地址").fill("國防醫學大學護理學院");
    await press(dialog.getByRole("button", { name: "加入", exact: true }));
    await until(async () => (await sectionTitles()).length === before + 1, { message: "區塊沒有加進清單" });
    await preview.locator(".ls-embed").first().waitFor({ timeout: 10000 });
  });

  await step("保存並寫回檔案", async () => {
    // One 保存 in the top bar saves every changed page (the move was copied to the English page too).
    const save = page.locator(".studio-bar").getByRole("button", { name: /^保存/ });
    await press(save);
    await until(() => {
      const html = read("index.html");
      return html.includes(">實證護理研究室<") && html.includes("output=embed") && html.indexOf('class="news"') < html.indexOf('class="statement"') && exists("css/labsite-blocks.css");
    }, { message: "index.html 沒有寫入預期的修改" });
    await until(() => {
      const en = read("en/index.html");
      return en.indexOf('class="news"') < en.indexOf('class="statement"');
    }, { message: "英文頁的排序沒有一起保存" });
    await until(() => save.isDisabled(), { message: "保存後按鈕應該停用" });
  });

  await step("新增頁面（中英各一頁並放進選單）", async () => {
    await press(page.getByRole("button", { name: "頁面與選單" }));
    await press(page.getByRole("button", { name: "新增頁面" }));
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("頁面名稱（中文）").fill("招生說明會");
    await dialog.getByLabel("英文名稱").fill("Open Day");
    await press(dialog.getByRole("button", { name: "建立頁面" }));
    await until(() => exists("open-day.html") && exists("en/open-day.html") && read("js/data.js").includes("open-day"), {
      message: "新頁面或選單沒有寫入",
    });
    await until(async () => (await preview.locator("h1").first().textContent()).includes("招生說明會"), {
      message: "編輯器沒有切到新頁面",
    });
  });

  await step("畫面沒有左右溢出", async () => {
    const wide = await overflow(page);
    if (wide) throw new Error(wide);
  });

  await step("沒有 JavaScript 錯誤", async () => {
    if (errors.length) throw new Error(errors.slice(0, 3).join("；"));
  });

  if (shots) {
    fs.mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, `editor-${t.id}.png`) }).catch(() => {});
  }
  const capture = shots ? (view, name) => view.screenshot({ path: path.join(shots, name + "-" + t.id + ".png"), scale: "css" }) : null;
  await step("雲端送審、撤回、跨日提醒及多人核對公開版", () => academicCloudFlow(browser, t.context, capture));
  await browser.close();
  return record;
}
