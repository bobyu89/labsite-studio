import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { join, relative, sep } from "node:path";
import { until } from "./targets.js";
import { fakeEnv, scriptedFetch } from "../cloud-fakes.js";
import { createApp } from "../../cloud/src/api.js";
import { serve } from "../../cloud/src/sites.js";
import { saveForm } from "../../cloud/src/visitors.js";
import { createSite, getSite, addMember, setMemberRole } from "../../cloud/src/repo.js";

// A new in-memory D1 + R2 for each browser. Requests stay local, including
// authentication, prepublish checks, commits and the public site handler.
export async function academicCloudFlow(browser, options, capture) {
  const studio = "http://localhost:8787";
  const web = "https://sites.example";
  const reviewYear = Math.max(2027, new Date().getUTCFullYear() + 1);
  const dueDate = reviewYear + "-06-15";
  const teacher = "teacher@example.com",
    assistant = "assistant@example.com";
  const env = fakeEnv({ STUDIO_URL: studio });
  const fetchImpl = scriptedFetch([[/openstreetmap.org/, { body: "ok" }]]);
  const app = createApp({ fetchImpl });
  const files = readdirSync("templates/basic", { withFileTypes: true, recursive: true })
    .filter((d) => d.isFile())
    .map((d) => {
      const src = join(d.parentPath, d.name);
      return { path: relative("templates/basic", src).split(sep).join("/"), bytes: readFileSync(src) };
    })
    .filter((d) => !d.path.startsWith("labsite/"));
  const site = await createSite(env, { slug: "demo", name: "教學研究室", files, author: teacher, message: "範本" });
  await addMember(env, site.id, teacher, "admin@lab.tw");
  await addMember(env, site.id, assistant, "admin@lab.tw");
  await setMemberRole(env, site.id, assistant, "contributor", "admin@lab.tw");

  await saveForm(env, site.id, { on: true, page: "contact.html" }, teacher);
  const errors = [];
  const file = readFileSync("dist/index.html");
  const current = () => getSite(env, site.id);
  const contexts = [];
  async function visit(as, slug = "demo") {
    const context = await browser.newContext({ ...options, serviceWorkers: "block" });
    contexts.push(context);
    await context.route(/^https?:/, async (route) => {
      const req = route.request(),
        { origin, pathname } = new URL(req.url());
      try {
        if (origin === studio && pathname === "/") return route.fulfill({ body: file, contentType: "text/html; charset=utf-8" });
        if (origin !== web && (origin !== studio || !pathname.startsWith("/api/"))) return route.abort();
        const init = { method: req.method(), headers: { ...req.headers(), ...(as && { "X-Dev-Email": as }) } };
        const body = req.postDataBuffer();
        if (body) init.body = body;
        const request = new Request(req.url(), init);
        const result = origin === web ? await serve(request, env, undefined, fetchImpl) : await app.fetch(request, env);
        const headers = Object.fromEntries(result.headers);

        return route.fulfill({ status: result.status, headers, body: Buffer.from(await result.arrayBuffer()) });
      } catch (e) {
        errors.push(e.message);
        await route.abort();
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(11000);
    await page.clock.setFixedTime(new Date("2027-05-10T15:59:59Z"));
    page.on("pageerror", (e) => errors.push(e.message));
    if (as)
      await page.addInitScript(() => {
        if (top === window) {
          localStorage.setItem("labsite.tour.v1", "done");
          localStorage.setItem("labsite.start.skip", "1");
        }
      });
    if (as) await page.goto(studio + "/?edit=" + slug);
    else await page.goto(web + "/" + slug + "/");

    return page;
  }
  const btn = (root, name) => root.getByRole("button", { name, exact: true });
  const bar = (page) => page.locator(".studio-bar");
  const open = async (page) => {
    await btn(page, "學術資料中心").click();
    await page.locator(".academics").waitFor();
    return page.locator(".academics");
  };
  try {
    // An assistant saves a batch without publishing it.
    const assistantPage = await visit(assistant);
    const helper = await open(assistantPage);
    await btn(helper, "依狀態產生中英文").click();
    await helper.getByLabel("西元學年度（選填）").fill("2027");
    await helper.getByLabel("碩士班").selectOption("open");
    await helper.getByLabel("博士班").selectOption("closed");
    await helper.getByLabel("截止日（選填）").fill("2027-05-10");
    await btn(helper, "預覽變更").click();
    await helper.getByText("核對 10 頁，共 12 處變更").waitFor();
    await btn(helper, "確認套用到草稿").click();
    await btn(helper, "回到編輯器").click();
    await btn(bar(assistantPage), "請老師發布").click();
    const dialog = assistantPage.getByRole("alertdialog").last();
    await btn(dialog, "送給老師").waitFor();
    assert.equal((await current()).published_commit, site.published_commit);
    assert.notEqual((await current()).draft_commit, site.draft_commit);
    const summary = dialog.locator(".ac-release");
    assert.match(await summary.innerText(), /招生資訊 · 10 頁有變更/);
    assert.match(await summary.innerText(), /PhD: closed/);
    assert(!(await dialog.innerText()).includes("你還沒保存的"));
    await summary.locator("summary").first().click();
    assert.match(await summary.innerText(), /Contact the lab for current openings/);
    await summary.locator("summary").first().click();
    await dialog.getByLabel("給老師的話（選填）").fill("2027 學年度博士班暫停招收");
    await btn(dialog, "送給老師").click();
    await assistantPage.getByText("已送給老師。老師發布後，網站就會更新。").first().waitFor();
    const last = await current();
    const visitor = await visit(null);
    await visitor.locator(".join__lead").getByText("本期招生資訊請向研究室確認。").waitFor();
    const teacherPage = await visit(teacher);
    await btn(bar(teacherPage), "發布").click();
    const confirm = teacherPage.getByRole("alertdialog");
    await btn(confirm, "仍要發布").waitFor();
    // Another change arrives while the teacher is reading the first summary.
    const form = await open(assistantPage);
    await btn(form, "論文成果").click();
    await btn(form, "新增論文").click();
    for (const [label, value] of [
      ["發表年份", "2027"],
      ["作者（依發表順序）", "Lin AB, Chen CD"],
      ["中文頁標題", "居家照護成效"],
      ["中文頁期刊或出處", "臨床護理研究"],
      ["英文頁標題", "Home-care outcomes"],
      ["英文頁期刊或出處", "Clinical Nursing Research"],
    ])
      await form.getByLabel(label).fill(value);
    await btn(form, "預覽變更").click();
    await form.getByText("核對 2 頁，共 2 處變更").waitFor();
    await btn(form, "訪客預覽").click();
    const focus = assistantPage.frameLocator('iframe[title="訪客頁面預覽"]').locator("[data-ls-review]");
    await focus.filter({ hasText: "居家照護成效" }).waitFor();
    await btn(form, "切換英文").click();
    await focus.filter({ hasText: "Home-care outcomes" }).waitFor();
    await btn(form, "返回核對").click();
    await btn(form, "確認套用到草稿").click();
    await btn(form, "回到編輯器").click();
    if (await btn(bar(assistantPage), "保存").isEnabled()) await btn(bar(assistantPage), "保存").click();
    await until(async () => (await current()).draft_commit !== last.draft_commit, { message: "新增論文未保存" });
    assert(!(await confirm.innerText()).includes("居家照護成效"));
    const refused = teacherPage.waitForResponse((r) => r.url().endsWith("/publish") && r.request().method() === "POST");
    await btn(confirm, "仍要發布").click();
    assert.equal((await refused).status(), 409);
    assert.equal((await current()).published_commit, site.published_commit);
    // Reopen the saved revision and check both kinds of changes.
    await teacherPage.goto(studio + "/?edit=demo");
    await btn(bar(teacherPage), "發布").click();
    await btn(confirm, "仍要發布").waitFor();
    assert.match(await confirm.locator(".ac-release").innerText(), /招生報名表獨立運作/);
    assert.match(await confirm.locator(".ac-release").innerText(), /Home-care outcomes/);
    assert.match(await confirm.locator(".ac-release").innerText(), /居家照護成效/);
    const latest = await current();

    await btn(confirm, "仍要發布").click();
    await btn(teacherPage, "繼續修改").waitFor();
    assert.equal((await current()).published_commit, latest.draft_commit);
    const receipt = teacherPage.locator(".ac-published");
    const publishedLinks = async () => receipt.locator("a").evaluateAll((nodes) => nodes.map((a) => a.href));
    assert.deepEqual(await publishedLinks(), [
      web + "/demo/contact.html",
      web + "/demo/en/contact.html",
      web + "/demo/publications.html",
      web + "/demo/en/publications.html",
    ]);
    await visitor.reload();
    assert.match(await visitor.locator(".join__lead").innerText(), /博士班暫停招收/);
    await visitor.goto(web + "/demo/en/contact.html");
    assert.match(await visitor.locator(".join__lead").innerText(), /PhD: closed/);

    await visitor.goto((await publishedLinks())[3]);
    await visitor.getByText("Home-care outcomes", { exact: true }).waitFor();
    await teacherPage.goto(studio + "/?edit=demo");
    await btn(bar(teacherPage), "發布").waitFor();
    assert.equal(await btn(teacherPage, "核對招生狀態").count(), 0);
    await teacherPage.locator(".intake-banner").getByText(/今天截止/).waitFor();
    // Keep this tab open across midnight in Taipei. The clock updates
    // without navigation, even though the editor was left on the page.
    await teacherPage.clock.setFixedTime(new Date("2027-05-10T16:00:01Z"));
    await teacherPage.locator(".intake-banner").getByText(/公開版招生截止日已過/).waitFor();
    await btn(teacherPage, "核對招生狀態").click();
    const revisit = teacherPage.locator(".academics");
    assert.equal(await revisit.getByLabel("碩士班").inputValue(), "open");
    assert.equal(await revisit.getByLabel("博士班").inputValue(), "closed");
    assert.equal(await revisit.getByLabel("截止日（選填）").inputValue(), "2027-05-10");
    await btn(revisit, "填入本期已截止").click();
    assert.equal(await revisit.getByLabel("碩士班").inputValue(), "ended");
    assert.equal(await revisit.getByLabel("博士班").inputValue(), "closed");
    assert.equal(await revisit.getByLabel("截止日（選填）").inputValue(), "");
    await btn(revisit, "預覽變更").click();
    await revisit.getByText("核對 10 頁，共 12 處變更").waitFor();
    await btn(revisit, "確認套用到草稿").click();
    await btn(revisit, "回到編輯器").click();
    await btn(bar(teacherPage), "發布").click();
    await btn(confirm, "仍要發布").waitFor();
    assert.match(await confirm.locator(".ac-release").innerText(), /applications closed/);
    assert.doesNotMatch(await confirm.locator(".ac-release").innerText(), /Home-care outcomes/);
    await visitor.goto(web + "/demo/contact.html");
    assert.match(await visitor.locator(".join__lead").innerText(), /招收中/);
    await btn(confirm, "仍要發布").click();
    await btn(teacherPage, "繼續修改").waitFor();
    await visitor.reload();
    assert.match(await visitor.locator(".join__lead").innerText(), /碩士班本期已截止/);
    await visitor.goto(web + "/demo/en/index.html");
    assert.match(await visitor.locator(".join__lead").innerText(), /applications closed/);
    assert.equal(await visitor.locator("[data-ls-review]").count(), 0);
    assert.deepEqual(await publishedLinks(), [web + "/demo/contact.html", web + "/demo/en/contact.html"]);
    await btn(receipt, "檢查報名表設定").click();
    const settings = teacherPage.getByRole("dialog", { name: "招生報名表" });
    await settings.getByText("在公開網站顯示報名表").waitFor();
    assert.ok(await settings.getByRole("checkbox").isChecked());
    await btn(settings, "關閉").click();
    // The teacher can still undo the release after inspecting the form.
    // Rollback moves just the public pointer. No draft, paper or form is lost.
    const second = await current();
    await btn(teacherPage, "回到上一版").click();
    await until(async () => (await current()).published_commit === latest.draft_commit, { message: "公開網站沒有回到上一版" });
    assert.equal((await current()).draft_commit, second.draft_commit);
    await visitor.goto(web + "/demo/contact.html");
    assert.match(await visitor.locator(".join__lead").innerText(), /招收中/);
    assert.equal(await visitor.locator("#labsite-form").count(), 1);
    await visitor.goto(web + "/demo/en/publications.html");
    await visitor.getByText("Home-care outcomes", { exact: true }).waitFor();
    await teacherPage.goto(studio + "/?edit=demo");
    await btn(bar(teacherPage), "發布").waitFor();
    // Although the new draft no longer has a deadline, students are
    // reading the expired version again. Show both versions side by side.
    await btn(teacherPage, "核對招生狀態").click();
    const copies = teacherPage.locator(".intake-copies");
    await copies.getByText("訪客現在看到").waitFor();
    assert.match(await copies.locator("section").first().innerText(), /招收中/);
    assert.match(await copies.locator("section").last().innerText(), /本期已截止/);
    assert.equal(await btn(teacherPage, "確認公開內容正確").count(), 0);
    const publicLinks = await copies.getByRole("link").evaluateAll((anchors) => anchors.map((a) => a.href));
    assert.deepEqual(publicLinks, [web + "/demo/contact.html", web + "/demo/en/contact.html"]);
    assert.equal(await copies.locator("section").last().getByRole("link").count(), 0);
    await capture?.(teacherPage, "intake-compare");
    await btn(teacherPage.getByRole("dialog"), "關閉").click();
    await btn(bar(teacherPage), "發布").click();
    await btn(confirm, "仍要發布").waitFor();
    assert.match(await confirm.locator(".ac-release").innerText(), /applications closed/);
    await btn(confirm, "先不要").click();
    assert.equal((await current()).published_commit, latest.draft_commit);

    // A hand-written site has no template markers. The teacher explicitly
    // chooses two short paragraphs. Headlines, news, links and the unselected
    // recruitment notice are not part of the new shared statement.
    const legacy = (body, lang) =>
      Buffer.from(
        '<!doctype html><html lang="' +
          lang +
          '"><head><meta charset="utf-8"><title>舊站</title></head>' +
          "<body><main><section><h1>招生資訊</h1>" +
          body +
          "</section></main></body></html>",
      );
    const existing = await createSite(env, {
      slug: "archive",
      name: "舊站",
      author: teacher,
      message: "手寫網站",
      files: [
        {
          path: "index.html",
          bytes: legacy(
            '<p id="apply">研究室接受申請</p><p id="other">專案招募研究助理</p>' +
              '<p id="link">招生簡章 <a href="info.pdf">下載</a></p><div id="news"><p>歷年招生消息</p></div>',
            "zh-Hant",
          ),
        },
        { path: "about.html", bytes: legacy("<p>研究室歷史</p>", "zh-Hant") },
        { path: "en/index.html", bytes: legacy('<p id="apply">We are accepting new students.</p>', "en") },
      ],
    });
    await addMember(env, existing.id, teacher, "admin@lab.tw");
    await addMember(env, existing.id, assistant, "admin@lab.tw");
    await setMemberRole(env, existing.id, assistant, "contributor", "admin@lab.tw");
    const legacyEditor = await visit(teacher, "archive");
    const legacyCenter = await open(legacyEditor);
    await legacyCenter.getByText("選擇要同步的招生說明").waitFor();
    assert.equal(await legacyCenter.getByRole("checkbox").count(), 3);
    await legacyCenter.getByRole("checkbox", { name: /研究室接受申請/ }).check();
    await legacyCenter.getByRole("checkbox", { name: /We are accepting/ }).check();
    await legacyCenter.getByLabel("中文招生說明").fill("本期碩士班可洽詢");
    await legacyCenter.getByLabel("英文招生說明").fill("Master’s inquiries welcome.");
    await btn(legacyCenter, "預覽變更").click();
    await legacyCenter.getByText("核對 2 頁，共 2 處變更").waitFor();
    await btn(legacyCenter, "訪客預覽").click();
    const marked = legacyEditor.frameLocator('iframe[title="訪客頁面預覽"]').locator("[data-ls-review]");
    await marked.filter({ hasText: "碩士班可洽詢" }).waitFor();
    await btn(legacyCenter, "切換英文").click();
    await marked.filter({ hasText: "Master’s inquiries welcome." }).waitFor();
    await btn(legacyCenter, "返回核對").click();
    await btn(legacyCenter, "確認套用到草稿").click();
    await btn(legacyCenter, "回到編輯器").click();
    await btn(bar(legacyEditor), "發布").click();
    const legacyConfirm = legacyEditor.getByRole("alertdialog");
    await legacyConfirm.locator(".ac-release").getByText("招生資訊 · 2 頁有變更").waitFor();
    await legacyConfirm.getByRole("button", { name: /^(仍要)?發布$/ }).click();
    await btn(legacyEditor, "繼續修改").waitFor();
    await visitor.goto(web + "/archive/");
    assert.equal(await visitor.locator("[data-ls-join]").count(), 1);
    assert.equal(await visitor.locator("#apply").textContent(), "本期碩士班可洽詢");
    assert.equal(await visitor.locator("#other").textContent(), "專案招募研究助理");
    assert.equal(await visitor.locator("#link a").getAttribute("href"), "info.pdf");
    assert.equal(await visitor.locator("#news").textContent(), "歷年招生消息");
    await visitor.goto(web + "/archive/en/index.html");
    assert.equal(await visitor.locator("[data-ls-join]").textContent(), "Master’s inquiries welcome.");
    await legacyEditor.goto(studio + "/?edit=archive");
    const again = await open(legacyEditor);
    assert.equal(await again.getByLabel("中文招生說明").inputValue(), "本期碩士班可洽詢");
    assert.equal(await again.getByLabel("英文招生說明").inputValue(), "Master’s inquiries welcome.");
    // A second teacher tab checks the same release. Inspecting public text
    // must leave edits in the admissions form alone, even after a conflict.
    const stale = await visit(teacher, "archive");
    const staleCenter = await open(stale);
    await staleCenter.getByLabel("中文招生說明").fill("尚未套用的想法");
    await btn(staleCenter, "查看公開版與核對紀錄").click();
    await staleCenter.getByLabel("核對依據").selectOption("principal");
    const before = await getSite(env, existing.id);
    await btn(again, "查看公開版與核對紀錄").click();
    await again.getByLabel("核對依據").selectOption("meeting");
    await again.getByLabel("下次核對日（選填）").fill(dueDate);
    await btn(again, "確認公開內容正確").click();
    await again.getByText("已登記核對，網站內容維持原狀。").waitFor();
    await btn(again, "回到編輯器").click();
    await stale.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.equal(await staleCenter.getByLabel("核對依據").inputValue(), "principal");
    await btn(staleCenter, "確認公開內容正確").click();
    await staleCenter.getByRole("alert").filter({ hasText: /核對紀錄已更新/ }).waitFor();
    await btn(staleCenter, "重新讀取公開版").click();
    await staleCenter.locator(".intake-record").getByText(/研究室會議/).waitFor();
    await btn(staleCenter, "編輯招生草稿").click();
    assert.equal(await staleCenter.getByLabel("中文招生說明").inputValue(), "尚未套用的想法");
    assert.deepEqual(await getSite(env, existing.id), before);
    await visitor.reload();
    const publicHtml = await visitor.content();
    assert.doesNotMatch(publicHtml, /teacher@example.com|研究室會議|尚未套用的想法/);
    assert.ok(!publicHtml.includes(dueDate));

    // The dashboard opens the relevant site and task in a single click.
    await legacyEditor.clock.setFixedTime(new Date(dueDate + "T04:00:00Z"));
    await legacyEditor.goto(studio + "/");
    const card = legacyEditor.locator(".site-row").filter({ hasText: "舊站" });
    await card.locator(".intake-action").getByText(/招生資訊已到核對日/).waitFor();
    await capture?.(legacyEditor, "intake-sites");
    await btn(card, "核對招生狀態").click();
    await again.locator(".intake-record").getByText(/研究室會議/).waitFor();
    assert.equal(await again.getByLabel("下次核對日（選填）").inputValue(), "");
    await capture?.(legacyEditor, "intake-due");
    await btn(again, "回到編輯器").click();

    // A contributor landing on a page without markers still sees the
    // reminder. They can prepare the edit, but cannot confirm it for a PI.
    await assistantPage.clock.setFixedTime(new Date(reviewYear + "-06-16T04:00:00Z"));
    const endpoint = "**/api/sites/" + existing.id + "/intake-review";
    await assistantPage.route(endpoint, (route) => route.fulfill({ status: 503, json: { error: "暫時無法讀取" } }));
    await assistantPage.goto(studio + "/?edit=archive&page=about.html");
    const banner = assistantPage.locator(".intake-banner");
    await banner.getByText("暫時無法核對公開版招生資訊").waitFor();
    await assistantPage.unroute(endpoint);
    await btn(banner, "重試").click();
    await btn(banner, "核對招生狀態").click();
    const readOnly = assistantPage.locator(".academics");
    await readOnly.locator(".intake-record").getByText(/研究室會議/).waitFor();
    assert.equal(await readOnly.locator(".intake-form").count(), 0);
    assert.equal(await btn(readOnly, "確認公開內容正確").count(), 0);
    await btn(readOnly, "編輯招生草稿").click();
    assert.ok(await readOnly.getByLabel("中文招生說明").isEditable());
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}
