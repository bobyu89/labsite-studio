import test from "node:test";
import assert from "node:assert/strict";
import "./dom.js";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { createApp } from "../cloud/src/api.js";
import {
  addMember,
  setMemberRole,
  createSite,
  commitChanges,
  getSite,
  expectedVersion,
  getSettings,
  setSetting,
  resolveRef,
  utf8,
} from "../cloud/src/repo.js";
import { confirmIntake, intakeStatus } from "../cloud/src/intake-review.js";
import { formEntries, saveForm, submitForm } from "../cloud/src/visitors.js";
import { cloudApi } from "../src/site/cloud.js";
import { admissionIndex, admissionText, taipeiDate } from "../src/site/admissions.js";
import { intakeIdentity, intakeReminder, intakeSummary, reviewInputError, reviewProblem, shiftDay } from "../src/site/intakeReview.js";

const teacher = "teacher@lab.test";
const assistant = "assistant@lab.test";
const other = "colleague@lab.test";
const admin = "admin@lab.tw";
const wrap = (text) => "<!doctype html><html><head><title>Lab</title></head><body><main>" + text + "</main></body></html>";
const entry = (path, body) => ({ path, html: wrap(body) });
const file = ({ path, html }) => ({ path, bytes: utf8(html) });
const marked = (text) => "<p data-ls-join>" + text + "</p>";
const dated = (deadline) => {
  const fields = { year: "2028", masters: "open", doctoral: "closed", assistant: "omit", deadline };
  return '<p data-ls-join data-ls-intake="v1:2028:open:closed:omit:' + deadline + '">' + admissionText(fields, "zh") + "</p>";
};
const pages = [
  entry("index.html", "<h1>首頁沒有招生欄位</h1>"),
  entry("contact.html", marked("請洽研究室")),
  entry("en/contact.html", marked("Contact us.")),
];
const status = (n) => (e) => e.status === n;

async function fixture(content = pages, live = true) {
  const env = fakeEnv();
  const site = await createSite(env, {
    slug: "intake",
    name: "測試",
    author: teacher,
    files: content.map(file),
    message: "初始化",
    live,
  });
  const { id } = site;
  for (const user of [teacher, assistant, other]) await addMember(env, id, user, admin);
  await setMemberRole(env, id, assistant, "contributor", admin);
  const app = createApp({ fetchImpl: scriptedFetch([]) });
  const as = (email) => cloudApi((path, init) => app.request("http://localhost" + path, init, { ...env, DEV_USER_EMAIL: email }));
  const api = as(teacher);
  const input = { published: site.published_commit, previous: null, source: "meeting", nextDate: "2098-02-01" };
  const change = (...entries) => commitChanges(env, id, { author: assistant, message: "修改草稿", files: entries.map(file) });
  const release = async () => {
    const version = expectedVersion(await getSite(env, id));
    return api.publish(id, version.draft, version);
  };
  const events = async () =>
    (await env.DB.prepare("SELECT * FROM events WHERE site_id = ? AND kind = 'intake_review'").bind(id).all()).results;
  return { env, id, site, as, api, input, change, release, events };
}

test("Taipei date boundaries distinguish a private reminder from a public deadline", () => {
  const day = "2028-02-29";
  assert.equal(shiftDay("2027-12-31", 1), "2028-01-01");
  assert.equal(shiftDay("2028-02-28", 1), day);
  const now = taipeiDate(new Date("2028-02-29T15:59:59Z"));
  const tomorrow = taipeiDate(new Date("2028-02-29T16:00:00Z"));
  const live = intakeSummary(admissionIndex([entry("index.html", dated(day))], "2028-02-28"));
  const review = { matches: true, nextDate: "2028-02-18" };
  assert.equal(intakeReminder(live, null, "2028-02-21"), null);
  assert.equal(intakeReminder(live, null, "2028-02-22").kind, "soon");
  assert.match(intakeReminder(live, null, now).text, /今天截止/);
  assert.equal(reviewProblem(live, now), "");
  assert.equal(intakeReminder(live, review, "2028-02-18").kind, "due");
  assert.equal(intakeReminder(live, review, tomorrow).kind, "expired");
  assert.match(reviewProblem(live, tomorrow), /截止日已過/);
  assert.equal(intakeReminder(live, { ...review, matches: false }, now).kind, "changed");
  assert.equal(intakeReminder(null, review, now), null);
});

test("review inputs require a known source and an optional real future date", () => {
  const check = (source, nextDate) => reviewInputError({ source, nextDate }, "2028-02-28");
  for (const date of [null, undefined, [], "2028-02-28", "2028-02-30", "2029-02-29", "2028-3-1", "2028-01-01"])
    assert.ok(check("meeting", date), String(date));
  for (const source of ["", "unknown", "__proto__", "constructor", ["meeting"]]) assert.ok(check(source, ""));
  assert.equal(check("guide", "2028-02-29"), "");
  assert.equal(check("principal", ""), "");
});

test("the intake comparison ignores papers and file order, retaining both languages, multiplicity and locations", () => {
  const signature = (content) => intakeIdentity(intakeSummary(admissionIndex(content)));
  const base = signature(pages);
  assert.equal(base, signature([pages[2], pages[1], entry("index.html", "新論文")]));
  assert.equal(base, signature([pages[0], entry("contact.html", "其他段落" + marked("請洽研究室")), pages[2]]));
  assert.notEqual(base, signature([...pages.slice(0, 2), entry("en/contact.html", marked("Closed."))]));
  assert.notEqual(base, signature([...pages, entry("news.html", marked("請洽研究室"))]));
  assert.notEqual(base, signature([pages[0], entry("more.html", marked("請洽研究室")), pages[2]]));
  assert.notEqual(base, signature([pages[0], entry("contact.html", marked("請洽研究室").repeat(2)), pages[2]]));
  const missing = intakeSummary(admissionIndex([pages[0]]));
  assert.equal(intakeReminder(missing, null), null);
  assert.match(intakeReminder(missing, { matches: false }).text, /找不到/);
});

test("a malformed first slot cannot conceal an earlier public deadline on another page", () => {
  const content = [
    entry("index.html", '<p data-ls-join data-ls-intake="bad">請核對</p>'),
    entry("other.html", dated("2028-03-30")),
    entry("contact.html", dated("2028-03-01")),
  ];
  const live = intakeSummary(admissionIndex(content, "2028-03-02"));
  assert.equal(live.inconsistent, true);
  assert.equal(live.deadline, "2028-03-01");
  assert.equal(intakeReminder(live, null, "2028-02-28").kind, "conflict");
  assert.equal(intakeReminder(live, null, "2028-03-02").kind, "expired");
  assert.ok(reviewProblem(live, "2028-02-28"));
});

test("a teacher checks the published pages without touching a newer draft, the inbox or any public bytes", async () => {
  const { env, site, id, as, api, input, change, events } = await fixture();
  await saveForm(env, id, { on: true, page: "contact.html", title: "表單標題", intro: "表單說明" }, teacher);
  await submitForm(
    env,
    site,
    { features: ["forms"] },
    {
      name: "測試申請者",
      email: "student@lab.test",
      message: "詢問申請程序",
      agree: true,
      t: 3500,
    },
  );
  await change(entry("contact.html", marked("草稿已經截止")));
  const original = await getSite(env, id);
  const contents = new Map(env.BLOBS.store);
  const initial = await api.intakeStatus(id);
  assert.equal(initial.review, null);
  assert.equal(initial.published, site.published_commit);
  assert.deepEqual(initial.live, intakeSummary(admissionIndex(pages)));
  assert.deepEqual(initial.form, { on: true, page: "contact.html" });
  assert.doesNotMatch(JSON.stringify(initial), /標題|說明文字|表單說明|student@lab|申請程序|測試申請者|草稿已經截止/);

  const { review } = await api.confirmIntake(id, { ...input, by: other, at: 0, signature: "client", comment: "不要寫進紀錄" });
  assert.ok(review.id && review.at > 0);
  assert.equal(review.by, teacher);
  assert.equal(review.published, original.published_commit);
  assert.notEqual(review.published, original.draft_commit);
  assert.equal(review.matches, true);
  assert.equal(review.nextDate, input.nextDate);
  assert.equal(review.signature, undefined);
  assert.deepEqual(await getSite(env, id), original);
  assert.deepEqual(env.BLOBS.store, contents);
  const rows = await events();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actor, teacher);
  assert.equal(rows[0].commit_id, original.published_commit);
  assert.equal((await formEntries(env, id))[0].read, false);
  const key = "intake-review:" + id;
  const stored = (await getSettings(env, [key]))[key];
  assert.doesNotMatch(stored, /不要寫進紀錄|student@lab|請洽研究室|草稿已經截止/);

  const helper = await as(assistant).intakeStatus(id);
  assert.deepEqual(helper, { ...initial, form: null, review });
  await assert.rejects(() => as(assistant).confirmIntake(id, { ...input, previous: review.id }), status(403));
  await assert.rejects(() => as("outside@lab.test").intakeStatus(id), status(403));
  await setSetting(env, "plan:" + id, JSON.stringify({ plan: "free" }), admin);
  assert.equal((await api.intakeStatus(id)).form, null);
});

test("a later paper release preserves the check, a changed statement invalidates it and undo restores it", async () => {
  const { api, id, input, change, release, env } = await fixture();
  const { review } = await api.confirmIntake(id, input);
  await change(entry("index.html", "<h1>新論文</h1>"));
  await release();
  const afterPaper = await api.intakeStatus(id);
  assert.notEqual(afterPaper.published, input.published);
  assert.deepEqual(afterPaper.review, review);
  await assert.rejects(() => api.confirmIntake(id, { ...input, previous: review.id }), status(409));
  await change(entry("en/contact.html", marked("Applications closed.")));
  const { undoId } = await release();
  const changed = await api.intakeStatus(id);
  assert.deepEqual(changed.review, { ...review, matches: false });
  assert.equal(intakeReminder(changed.live, changed.review).kind, "changed");
  await api.undoPublication(id, undoId, expectedVersion(await getSite(env, id)));
  assert.deepEqual((await api.intakeStatus(id)).review, review);
});

test("two teachers cannot replace each other's checks using a stale tab, even on the same release", async () => {
  const { api, id, input, as, events } = await fixture();
  const results = await Promise.allSettled([api.confirmIntake(id, input), as(other).confirmIntake(id, { ...input, source: "guide" })]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.status, 409);
  const { review } = await api.intakeStatus(id);
  assert.equal((await events()).length, 1);
  for (const previous of [undefined, null, "outdated"]) {
    await assert.rejects(() => api.confirmIntake(id, { ...input, previous }), status(409));
  }
  const update = await as(other).confirmIntake(id, { ...input, previous: review.id, source: "department", nextDate: "" });
  assert.notEqual(update.review.id, review.id);
  assert.equal(update.review.by, other);
  assert.equal(update.review.nextDate, "");
  assert.equal((await events()).length, 2);
});

test("the server refuses absent, expired or conflicting public text and invalid review inputs", async () => {
  for (const [content, live] of [
    [pages, false],
    [[pages[0]], true],
    [[entry("index.html", dated("2020-02-03"))], true],
    [[entry("index.html", marked("  "))], true],
    [[entry("index.html", marked("請洽研究室") + marked("已截止"))], true],
    [[entry("index.html", marked("<a>請洽研究室</a>"))], true],
  ]) {
    const { api, id, input, events } = await fixture(content, live);
    const data = await api.intakeStatus(id);
    if (!live) assert.equal(data.live, null);
    await assert.rejects(() => api.confirmIntake(id, input), status(409));
    assert.equal((await events()).length, 0);
  }
  const { api, id, input, events } = await fixture();
  for (const body of [{ source: "__proto__" }, { nextDate: "2000-01-01" }, { nextDate: "2099-02-29" }, { nextDate: null }])
    await assert.rejects(() => api.confirmIntake(id, { ...input, ...body }), status(400));
  await assert.rejects(() => api.confirmIntake(id, { ...input, previous: undefined }), status(409));
  assert.equal((await events()).length, 0);
});

test("the server keeps the deadline day open until midnight in Taipei", async () => {
  const { env, site, input, events } = await fixture([entry("index.html", dated("2028-02-29"))]);
  const finish = Date.parse("2028-02-29T16:00:00Z");
  const saved = await confirmIntake(env, site, teacher, input, finish - 1);
  assert.equal(saved.at, finish - 1);
  await assert.rejects(() => confirmIntake(env, site, teacher, { ...input, previous: saved.id }, finish), status(409));
  assert.equal((await events()).length, 1);
});

test("confirming re-reads the public HTML even when the summary was cached", async () => {
  const { env, site, api, id, input, events } = await fixture();
  const { tree } = await resolveRef(env, site, "published");
  const { live } = await api.intakeStatus(id);
  assert.equal(live.pages, 2);
  assert.ok(env.BLOBS.store.delete("b/" + tree.get("contact.html").hash));
  await assert.rejects(() => api.confirmIntake(id, input), status(409));
  assert.equal((await events()).length, 0);
  assert.equal((await getSettings(env, ["intake-review:" + id]))["intake-review:" + id], undefined);
});

test("withdrawn publishing rights or changed public and review pointers are checked inside the final write", async () => {
  for (const scenario of ["revoke", "publish", "replace"]) {
    const { env, site, id, input, events, change, release } = await fixture();
    if (scenario === "publish") await change(entry("contact.html", marked("新公告")));
    const snapshot = await getSite(env, id);
    const batch = env.DB.batch.bind(env.DB);
    let competing;
    env.DB.batch = async (commands) => {
      env.DB.batch = batch;
      if (scenario === "revoke") await setMemberRole(env, id, teacher, "contributor", admin);
      if (scenario === "publish") await release();
      if (scenario === "replace") competing = await confirmIntake(env, site, other, input);
      return batch(commands);
    };
    await assert.rejects(() => confirmIntake(env, snapshot, teacher, input), status(409), scenario);
    assert.deepEqual((await intakeStatus(env, await getSite(env, id))).review, competing ?? null);
    assert.equal((await events()).length, competing ? 1 : 0);
  }
});

test("a damaged visitor form configuration cannot hide a valid intake review", async () => {
  const { env, id, api, input } = await fixture();
  const { review } = await api.confirmIntake(id, input);
  await setSetting(env, "form:" + id, "{", teacher);
  const status = await api.intakeStatus(id);
  assert.deepEqual(status.review, review);
  assert.equal(status.form, null);
});

test("an unreadable saved review cannot be silently replaced by a first confirmation", async () => {
  const { env, api, id, input, events } = await fixture();
  const key = "intake-review:" + id;
  for (const broken of ["{", "null", JSON.stringify({ id: "old", at: 10 })]) {
    await setSetting(env, key, broken, admin);
    await assert.rejects(() => api.intakeStatus(id), status(409));
    await assert.rejects(() => api.confirmIntake(id, input), status(409));
    assert.equal((await getSettings(env, [key]))[key], broken);
  }
  assert.equal((await events()).length, 0);
});
