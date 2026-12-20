// Test the actual single-file download with no server and no internet.
import assert from "node:assert/strict";
import { pickTargets, overflow, until } from "./targets.js";

const demo = new URL("../../tools/academic-demo/dist/index.html", import.meta.url).href;
const targets = pickTargets(process.argv);
assert.ok(targets.length, "請指定可用的瀏覽器。");
for (const target of targets) {
  const executablePath = target.type.name() === "chromium" ? process.env.CHROMIUM_PATH : undefined;
  const browser = await target.type.launch({ executablePath });
  try {
    const context = await browser.newContext({ ...target.context, serviceWorkers: "block" });
    const requests = [],
      errors = [];
    await context.route(/^https?:/, (route) => {
      requests.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (e) => {
      if (e.type() === "error") errors.push(e.text());
    });
    const button = (name, root = page) => root.getByRole("button", { name, exact: true });
    const click = (name, root) => button(name, root).click();
    const left = page.locator(".studio-left");
    const right = page.locator(".studio-right");
    const bar = page.locator(".studio-bar");
    const save = bar.getByRole("button", { name: /^保存/ });
    const canvas = page.locator(".editor-canvas");
    const frame = (title) => page.frameLocator('iframe[title="' + title + '"]');
    const site = frame("真實網站預覽");
    const title = site.locator("h1.directory__title");
    const field = right.getByRole("textbox", { name: "標題", exact: true }).first();
    const latest = frame("學術資料即時預覽").locator("[data-ls-review]");
    const center = page.locator(".academics");
    const checkWidth = (node, width) => until(() => node.evaluate(
      (el, width) => el.ownerDocument.defaultView.innerWidth === width, width,
    ), { message: "預覽網站的寬度應為 " + width + " px" });
    const visitor = frame("訪客版網站");
    const options = async (name) => {
      await click("試用選項");
      await click(name);
    };
    const readBy = (root) => root.locator(".join__lead").innerText();
    const text = () => readBy(site);
    const initialSize = page.viewportSize();
    const tracked = async (value) => {
      await title.filter({ hasText: value }).waitFor();
      await until(async () => (await field.inputValue()) === value, { message: "標題欄位未更新" });
      await left.locator(".section-pick").filter({ hasText: value }).first().waitFor();
    };
    await page.goto(demo);
    await tracked("知行研究室");
    const original = await text();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(await title.evaluate((el) => el.isContentEditable), false);
    if (!target.phone) {
      for (const size of [{ width: 768, height: 900 }, { width: 1024, height: 768 }, { width: 1130, height: 820 }, initialSize]) {
        await page.setViewportSize(size);
        assert.equal(await overflow(page), null);
      }
      if (initialSize.width >= 1101) {
        await page.setViewportSize({ width: 1101, height: 900 });
        await page.getByRole("radio", { name: "特大", exact: true }).click();
        for (const name of ["中英對照", "論文與成員總表"]) {
          await click(name, left);
          assert.ok(await canvas.evaluate(el => el.clientWidth >= 280 && el.scrollWidth <= el.clientWidth + 1));
          assert.equal(await overflow(page), null);
          await click("回到內容", right);
        }
        await page.getByRole("radio", { name: "大", exact: true }).click();
        await page.setViewportSize(initialSize);
      }
      const [tree, preview, form] = await Promise.all([left, canvas, right].map((el) => el.boundingBox()));
      assert.ok(tree.x < preview.x && preview.x < form.x && preview.width > form.width);
      assert.ok(Math.abs(tree.y - preview.y) < 2 && Math.abs(preview.y - form.y) < 2);
    } else {
      assert.ok((await title.boundingBox()).y < initialSize.height, "手機首屏看不到標題");
      await page.setViewportSize({ width: 320, height: 568 });
      await page.getByRole("radio", { name: "特大", exact: true }).click();
      assert.equal(await overflow(page), null);
      await page.getByRole("radio", { name: "大", exact: true }).click();
      await page.setViewportSize(initialSize);
      for (const [name, pane] of [["網站結構", left], ["改欄位", right], ["看預覽", canvas]]) {
        await click(name, bar);
        await until(async () => {
          const [top, region] = await Promise.all([bar.boundingBox(), pane.boundingBox()]);
          return Math.abs(region.y - top.y - top.height) < 3 && await button(name, bar).getAttribute("aria-current") === "location";
        }, { message: "切到「" + name + "」後上緣被遮住" });
      }
      await click("更多工具", bar);
      assert.ok(await button("下載此頁 HTML", bar).isVisible());
      await click("更多工具", bar);
    }

    // Use the actual page in the sandboxed frame, including its editor bridge.
    if (target.touch) await title.tap();
    else await title.click();
    await until(() => title.evaluate((el) => el.isContentEditable), { message: "預覽不能直接打字" });
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText("實證護理");
    await tracked("實證護理");
    await page.waitForTimeout(1050); // A long pause in a single edit.
    await page.keyboard.insertText("研究室");
    await page.keyboard.press("Enter");
    await tracked("實證護理研究室");
    // Undo immediately, before changing the inspector. The outer iframe's
    // srcdoc string still contains the initial HTML after in-place typing.
    await click("復原", bar);
    await tracked("知行研究室");
    if (target.touch) await title.tap();
    else await title.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText("取消這一段");
    await tracked("取消這一段");
    await page.keyboard.press("Escape");
    await tracked("知行研究室");
    assert.ok(await button("復原", bar).isDisabled());
    assert.ok(await button("重做", bar).isEnabled());
    await click("重做", bar);
    await tracked("實證護理研究室");
    // At each pause the page and inspector must agree. Cancelling after a
    // pause must still restore the value at the start of the whole edit.
    if (target.touch) await title.tap();
    else await title.click();
    await page.keyboard.press("ControlOrMeta+a");
    if (target.type.name() === "chromium") {
      const ime = await context.newCDPSession(page);
      await ime.send("Input.imeSetComposition", { text: "ㄌㄧㄣ", selectionStart: 3, selectionEnd: 3 });
      await title.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
      await page.waitForTimeout(350); // Unconfirmed IME text stays local even during a pause.
      assert.ok(await title.evaluate((el) => el.isContentEditable));
      assert.equal(await field.inputValue(), "實證護理研究室");
      await ime.send("Input.insertText", { text: "臨床" });
      await ime.detach();
    } else await page.keyboard.insertText("臨床");
    await tracked("臨床");
    await page.keyboard.insertText("照護");
    await tracked("臨床照護");
    await page.keyboard.insertText("研究室");
    await tracked("臨床照護研究室");
    await page.keyboard.press("Escape");
    await tracked("實證護理研究室");
    // Clearing and retyping must not remove the focused text control.
    await field.focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    assert.ok(await field.evaluate(el => el === document.activeElement));
    await page.keyboard.type("Nursing Research Lab");
    await tracked("Nursing Research Lab");
    await field.fill("臨床照護研究室");
    await tracked("臨床照護研究室");
    await click("復原", bar);
    await tracked("實證護理研究室");
    await click("重做", bar);
    await tracked("臨床照護研究室");
    if (initialSize.width >= 1280) {
      await click("電腦和手機並排", canvas);
      const phoneTitle = frame("手機尺寸預覽").locator("h1").filter({ hasText: "臨床照護研究室" });
      await phoneTitle.waitFor();
      await checkWidth(phoneTitle, 390);
      await checkWidth(title, 1200);
    }
    await click("手機尺寸", canvas);
    await page.locator(".canvas-frame.mobile").waitFor();
    await checkWidth(title, 390);
    await click("電腦尺寸", canvas);
    await checkWidth(title, 1200);
    await click("自適應寬度", canvas);
    await click("English", left);
    await title.filter({ hasText: "Zhixing Nursing Research Lab" }).waitFor();
    await click("中文", left);
    await tracked("臨床照護研究室");
    await left.locator('button[title="research.html"]').click();
    await page.locator(".studio-page").getByText("research.html", { exact: true }).waitFor();
    await left.locator('button[title="index.html"]').click();
    await tracked("臨床照護研究室");

    // The read-only visitor uses its own copy and cache, including after undo.
    const publicTitle = visitor.locator("h1.directory__title");
    assert.ok(await button("模擬發布", bar).isDisabled());
    // A plain inspector edit must not reload the document while we start
    // typing in the preview. The latest edit should reach the visitor.
    await title.evaluate(el => el.setAttribute("data-inspector-check", "true"));
    await field.fill("右欄剛修改");
    // No waiting or Enter between the final input and Save. Reload must
    // use the just-saved HTML, even though the frame was edited in place.
    if (target.touch) await title.tap();
    else await title.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText("臨床研究");
    await tracked("臨床研究");
    assert.equal(await title.getAttribute("data-inspector-check"), "true");
    await page.keyboard.insertText("中心");
    await save.click();
    await until(async () => (await save.isDisabled()) && (await button("模擬發布", bar).isEnabled()), {
      message: "立即保存時遺漏最後的文字",
    });
    await title.evaluate(el => el.setAttribute("data-before-reload", "true"));
    await click("重新載入預覽", canvas);
    await site.locator("h1.directory__title:not([data-before-reload])").waitFor();
    await tracked("臨床研究中心");
    await click("看網站", bar);
    assert.equal(await publicTitle.innerText(), "知行研究室");
    await publicTitle.click();
    assert.equal(await publicTitle.evaluate((el) => el.isContentEditable), false);
    assert.equal(await visitor.locator("[data-ls]").count(), 0);
    assert.equal(await overflow(page), null);
    await click("關閉", page.getByRole("dialog"));
    await click("模擬發布", bar);
    await click("確認模擬發布");
    await publicTitle.filter({ hasText: "臨床研究中心" }).waitFor();
    await click("回到上一版");
    await publicTitle.filter({ hasText: "知行研究室" }).waitFor();
    await click("關閉", page.getByRole("dialog"));
    await tracked("臨床研究中心");
    await options("重設試用");
    await click("取消");
    await tracked("臨床研究中心");
    await options("重設試用");
    await click("清除並載入範例");
    await tracked("知行研究室");
    console.log("✔ " + target.name + "  三欄編輯、雙向修改、復原重做、尺寸、語言、換頁、訪客版隔離和重設");

    // Check the first effect of typing, before submitting or writing a draft.
    await click("學術資料中心", left);
    await latest.filter({ hasText: original }).waitFor();
    await center.getByLabel("中文招生說明").fill("碩士班歡迎申請。");
    await latest.filter({ hasText: "碩士班歡迎申請。" }).waitFor();
    await center.getByLabel("英文招生說明").fill("Applications are open.");
    await latest.filter({ hasText: "Applications are open." }).waitFor();
    if (target.phone) {
      await click("看即時預覽", right);
      await until(async () => (await latest.boundingBox())?.y < initialSize.height, { message: "手機無法跳到招生預覽" });
      await click("回到欄位", canvas);
    }
    await click("手機尺寸", canvas);
    await checkWidth(latest, 390);
    await click("電腦尺寸", canvas);
    await checkWidth(latest, 1200);
    await click("自適應寬度", canvas);
    await bar.getByText("學術資料尚未套用", { exact: true }).waitFor();
    assert.ok(await save.isDisabled());
    await click("論文成果", center);
    await click("新增論文", center);
    for (const [label, value] of [
      ["發表年份", "2027"],
      ["作者（依發表順序）", "林怡文"],
      ["中文頁標題", "居家照護成效"],
      ["中文頁期刊或出處", "護理研究"],
    ]) {
      await center.getByLabel(label).fill(value);
    }
    await latest.filter({ hasText: "居家照護成效" }).waitFor();
    await center.getByLabel("英文頁標題").fill("Home care outcomes");
    await latest.filter({ hasText: "Home care outcomes" }).waitFor();
    await center.getByLabel("英文頁期刊或出處").fill("Clinical Nursing");
    await latest.filter({ hasText: "Clinical Nursing" }).waitFor();
    await click("回到清單", center);
    await click("取消", page.getByRole("alertdialog"));
    assert.equal(await center.getByLabel("英文頁期刊或出處").inputValue(), "Clinical Nursing");
    await click("預覽變更", center);
    await center.getByText("核對 2 頁，共 2 處變更").waitFor();
    await click("返回編輯", center);
    assert.equal(await center.getByLabel("中文頁標題").inputValue(), "居家照護成效");
    await click("回到清單", center);
    await click("放棄論文修改", page.getByRole("alertdialog"));
    await button("新增論文", center).waitFor();
    await click("招生資訊", center);
    assert.equal(await center.getByLabel("中文招生說明").inputValue(), "碩士班歡迎申請。");
    await left.locator('button[title="research.html"]').click();
    await click("取消", page.getByRole("alertdialog"));
    assert.equal(await center.getByLabel("中文招生說明").inputValue(), "碩士班歡迎申請。");
    assert.equal(await page.locator(".studio-page span").innerText(), "index.html");
    await click("關閉", right);
    await click("放棄修改", page.getByRole("alertdialog"));
    assert.equal(await text(), original);
    assert.ok(await save.isDisabled());
    console.log("✔ " + target.name + "  招生與論文在原工作區即時預覽，取消後未寫入草稿");

    await options("載入已截止的招生範例");
    await site.locator(".join__lead").filter({ hasText: "招收中" }).waitFor();
    const expired = await text();
    assert.match(expired, /招收中/);
    await click("核對招生狀態");
    await click("填入本期已截止");
    await click("預覽變更");
    await click("訪客預覽");
    const marker = page.frameLocator('iframe[title="訪客頁面預覽"]').locator("[data-ls-review]");
    await marker.filter({ hasText: "本期已截止" }).waitFor();
    if (target.phone) {
      const originalSize = page.viewportSize();
      for (const size of [{ width: 320, height: 568 }, { width: 568, height: 320 }, originalSize]) {
        await page.setViewportSize(size);
        await until(
          async () => {
            const back = await button("返回核對").boundingBox();
            const preview = await page.locator('iframe[title="訪客頁面預覽"]').boundingBox();
            if (!back || back.y < 0 || !preview || preview.y + preview.height > size.height) return false;
            return marker.evaluate((el) => {
              const rect = el.getBoundingClientRect();
              const bar = document.querySelector(".site-header");
              return rect.top > (bar?.getBoundingClientRect().bottom || 0) && rect.bottom <= innerHeight;
            });
          },
          { message: "預覽位置被選單遮住，或返回鍵超出螢幕" },
        );
        assert.equal(await overflow(page), null);
      }
    }
    await click("切換英文");
    await marker.filter({ hasText: "applications closed" }).waitFor();
    await click("修改前");
    await marker.filter({ hasText: "Master’s: open" }).waitFor();
    assert.equal(await overflow(page), null);
    await click("返回核對");
    await click("確認套用到草稿");
    await click("回到編輯器");
    assert.ok(await button("模擬發布").isDisabled());
    const updated = await text();
    assert.match(updated, /本期已截止/);
    await save.click();
    await click("看網站", bar);
    assert.equal(await readBy(visitor), expired);
    await click("關閉", page.getByRole("dialog"));
    await click("模擬發布");
    await page.locator(".ac-release").getByText("招生資訊 · 10 頁有變更").waitFor();
    await click("先不要");
    assert.equal(await text(), updated);
    await click("模擬發布");
    await click("確認模擬發布");
    assert.equal(await readBy(visitor), updated);
    await click("回到上一版");
    assert.equal(await readBy(visitor), expired);
    await click("關閉", page.getByRole("dialog"));
    assert.equal(await text(), updated);
    await click("核對招生狀態");
    const compare = page.locator(".intake-copies.compare");
    assert.match(await compare.locator("section").first().innerText(), /招收中/);
    assert.match(await compare.locator("section").last().innerText(), /本期已截止/);
    assert.equal(await button("確認公開內容正確").count(), 0);
    await click("回到編輯器");
    await page.reload();
    assert.equal(await text(), original);

    // Reviewing public text cannot save a draft or publish. The reminder
    // is private, can be revisited and may be cleared by a subsequent check.
    const next = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const dialog = page.getByRole("dialog").last();
    const basis = dialog.getByLabel("核對依據");
    const reminder = dialog.getByLabel("下次核對日（選填）");
    await click("學術資料中心", left);
    await click("查看公開版與核對紀錄", center);
    await basis.selectOption("meeting");
    await reminder.fill(next);
    assert.equal(await button("預覽變更").count(), 0);
    await click("確認公開內容正確");
    await dialog.getByText("已登記核對，網站內容維持原狀。").waitFor();
    await click("再次核對");
    assert.equal(await reminder.inputValue(), next);
    await click("取消");
    await click("回到編輯器");
    assert.ok(await button("保存").isDisabled());
    assert.ok(await button("模擬發布").isDisabled());
    await options("模擬到核對日");
    await page
      .locator(".intake-banner")
      .getByText(/招生資訊已到核對日/)
      .waitFor();
    await click("核對招生狀態");
    assert.match(await dialog.locator(".intake-record").innerText(), /示範老師 · 研究室會議/);
    assert.equal(await reminder.inputValue(), "");
    assert.equal(await overflow(page), null);
    await basis.selectOption("department");
    await click("確認公開內容正確");
    await dialog
      .locator(".intake-record")
      .getByText(/未設定下次核對日/)
      .waitFor();
    await click("回到編輯器");
    await click("試用選項");
    assert.equal(await button("模擬到核對日").count(), 0);
    assert.equal(await text(), original);
    await click("回到今天");
    await page.reload();
    await tracked("知行研究室");
    assert.equal(await overflow(page), null);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log("✔ " + target.name + "  離線預覽、發布、撤回、核對公開版、模擬提醒與重設");
  } finally {
    await browser.close();
  }
}
