// 遠端修改: the merge that writes an edited page back, which page a message
// is about, and applying the assistant's proposals without an editor.
import test from "node:test";
import assert from "node:assert/strict";
import "./dom.js";
const { lineHunks, merge3 } = await import("../src/site/merge.js");
const { roundTrip, sectionElements, setText, collectFields } = await import("../src/site/page.js");
const { buildContext, resolveChanges } = await import("../src/site/assistant.js");
const { safeEdit, pickPage, applyCards, remoteSummary } = await import("../src/site/remoteEdit.js");
const { readNews } = await import("../src/site/news.js");

const apply = (a, hunks) => {
  const out = [];
  let pos = 0;
  for (const h of hunks) {
    out.push(...a.slice(pos, h.start), ...h.lines);
    pos = h.end;
  }
  return [...out, ...a.slice(pos)];
};

test("lineHunks: the hunks turn one list of lines into the other", () => {
  const cases = [
    [[], []],
    [["a"], []],
    [[], ["a"]],
    [["a", "b", "c"], ["a", "b", "c"]],
    [["a", "b", "c"], ["a", "x", "c"]],
    [["a", "b", "c"], ["x", "a", "b", "c", "y"]],
    [["a", "b", "c", "d", "e"], ["a", "c", "e"]],
    [["a", "a", "b", "a"], ["a", "b", "a", "a"]],
  ];
  for (const [a, b] of cases) assert.deepEqual(apply(a, lineHunks(a, b)), b, JSON.stringify([a, b]));
  // Seeded pseudo-random edits of a longer file.
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 200; round++) {
    const a = Array.from({ length: 5 + rnd(60) }, () => "line " + rnd(12));
    const b = a.slice();
    for (let k = rnd(6); k > 0; k--) {
      const at = rnd(b.length + 1);
      if (rnd(3) === 0) b.splice(at, rnd(3));
      else if (rnd(2)) b.splice(at, 0, "new " + rnd(100));
      else b.splice(at, 1, "changed " + rnd(100));
    }
    assert.deepEqual(apply(a, lineHunks(a, b)), b);
  }
  assert.equal(lineHunks(Array.from({ length: 30 }, (_, i) => "a" + i), Array.from({ length: 30 }, (_, i) => "b" + i), 10), null, "too different: gives up");
});

test("merge3: their lines go into ours; touching lines are a conflict, never a guess", () => {
  const base = "one\ntwo\nthree\nfour\nfive\n";
  assert.deepEqual(merge3(base, base.replace("one", "ONE"), base.replace("four", "FOUR")), { ok: true, text: "ONE\ntwo\nthree\nFOUR\nfive\n" });
  assert.deepEqual(merge3(base, base, base.replace("three\n", "three\n3.5\n")), { ok: true, text: "one\ntwo\nthree\n3.5\nfour\nfive\n" });
  assert.deepEqual(merge3(base, base.replace("two\n", ""), base.replace("five", "5")), { ok: true, text: "one\nthree\nfour\n5\n" });
  assert.equal(merge3(base, base.replace("two", "2"), base.replace("two", "II")).reason, "conflict");
  assert.equal(merge3(base, base.replace("two", "2"), base.replace("three", "3")).reason, "conflict", "neighbouring lines");
  assert.deepEqual(merge3(base, base.replace("two", "2"), base.replace("two", "2")), { ok: true, text: base.replace("two", "2") }, "the same change on both sides");
});

// A page as a browser saved it, with the two things linkedom writes
// differently: an SVG element with a capital in its name, and &amp; in <title>.
const PAGE = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <title>護理 &amp; 創新研究室</title>
</head>
<body>
  <header>
    <svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs></svg>
  </header>
  <section class="hero">
    <h1>護理創新研究室</h1>
    <p class="lead">我們研究高齡者的認知訓練。</p>
  </section>
  <section class="section">
    <h2>研究主題</h2>
    <div class="card-grid">
      <article class="card"><svg viewBox="0 0 4 4"><clipPath id="c"><rect width="1"/></clipPath></svg><h3>認知訓練</h3><p>用遊戲延緩退化。</p></article>
      <article class="card"><svg viewBox="0 0 4 4"><clipPath id="c"><rect width="1"/></clipPath></svg><h3>長照科技</h3><p>把感測器帶進機構。</p></article>
    </div>
  </section>
  <section class="section">
    <h2>期刊論文</h2>
    <ol class="pub-list">
      <li class="pub-item"><span class="pub-item__index">1.</span>
        <p class="pub-item__text"><strong>Sung, C. M.</strong>, &amp; Chou, K. R. (2023). The effect of cognitive training. <em>Journal of Advanced Nursing</em>, 79(2), 1-12.</p></li>
      <li class="pub-item"><span class="pub-item__index">2.</span>
        <p class="pub-item__text"><strong>Sung, C. M.</strong> (2022). Another study. <em>Nursing Outlook</em>, 70(1), 3-9.</p></li>
    </ol>
  </section>
</body>
</html>
`;
const PAGE_EN = PAGE.replace("護理創新研究室</h1>", "Nursing Innovation Lab</h1>").replace("我們研究高齡者的認知訓練。", "We study cognitive training.").replace("研究主題", "Research").replace("期刊論文", "Journal Articles");
const DATA = `const SITE = {
  nameZh: "護理創新研究室",
  phone: "02-0000-0000",
};
const CONFIG = {
  SHEET_ID: "",
};
const FALLBACK_NEWS = [
  { date: "2026-10-01", category: "公告", content: "新學期開始", content_en: "New term", link: "" }
];
`;
const diffLinesOf = (a, b) => lineHunks(a.split("\n"), b.split("\n")).reduce((n, h) => n + Math.max(h.end - h.start, h.lines.length), 0);

test("safeEdit: only the edited line changes, though this parser would rewrite others", () => {
  assert.notEqual(roundTrip(PAGE), PAGE, "the fixture shows the problem: a plain round trip is not faithful here");
  const r = safeEdit(PAGE, (doc) => setText(sectionElements(doc)[0], collectFields(sectionElements(doc)[0]).find((f) => f.value === "護理創新研究室").path, "護理 & 創新研究室"));
  assert.equal(r.ok, true);
  assert.equal(r.html, PAGE.replace("<h1>護理創新研究室</h1>", "<h1>護理 &amp; 創新研究室</h1>"));
  assert.ok(r.html.includes("<linearGradient") && r.html.includes("<title>護理 &amp; 創新研究室</title>"), "the lines linkedom writes differently are untouched");

  assert.deepEqual(safeEdit(PAGE, () => false), { ok: false, reason: "stale" });
  assert.deepEqual(safeEdit(PAGE, () => {}), { ok: false, reason: "same" });
  // An edit on a line this parser cannot write back (an element name with a
  // capital that is not one of SVG's): refused, nothing guessed.
  const odd = PAGE.replace('<svg viewBox="0 0 10 10">', '<span class="brand">研究室</span><svg viewBox="0 0 10 10"><customShape></customShape>');
  const bad = safeEdit(odd, (doc) => {
    doc.querySelector(".brand").textContent = "新名字";
  });
  assert.deepEqual(bad, { ok: false, reason: "conflict" });
});

const labelOf = (x) => ({ "index.html": "首頁", "en/index.html": "Home", "publications.html": "成果發表", "research.html": "研究主題", "members.html": "研究成員" })[x] || x;
const PAGES = [
  { path: "index.html", label: "首頁", html: PAGE },
  { path: "research.html", label: "研究主題", html: PAGE.replace("用遊戲延緩退化。", "獨一無二的句子在這裡。") },
  { path: "publications.html", label: "成果發表", html: PAGE },
  { path: "members.html", label: "研究成員", html: PAGE },
  { path: "en/index.html", label: "Home", html: PAGE_EN },
];

test("pickPage: named first, then mentioned, quoted, by topic, else the home page", () => {
  assert.deepEqual(pickPage("研究主題：把第一段改短", PAGES), { page: "research.html", why: "named" });
  assert.deepEqual(pickPage("「成果發表」: 加一篇", PAGES), { page: "publications.html", why: "named" });
  assert.deepEqual(pickPage("research: shorten the first paragraph", PAGES), { page: "research.html", why: "named" });
  assert.deepEqual(pickPage("首頁：電話改了", PAGES), { page: "index.html", why: "named" });
  assert.deepEqual(pickPage("幫我把研究成員那頁的標題改成團隊", PAGES), { page: "members.html", why: "label" });
  assert.deepEqual(pickPage("把「獨一無二的句子」那句刪短一點", PAGES), { page: "research.html", why: "quote" });
  assert.deepEqual(pickPage("把「護理創新研究室」改成新名字", PAGES).why, "home", "quoted text on several pages decides nothing");
  assert.deepEqual(pickPage("加一篇論文 https://doi.org/10.1000/xyz", PAGES), { page: "publications.html", why: "topic" });
  assert.deepEqual(pickPage("新增一位碩士生王小明", PAGES), { page: "members.html", why: "topic" });
  assert.deepEqual(pickPage("下週三停課一次，公告一下", PAGES), { page: "index.html", why: "home" });
  assert.deepEqual(pickPage("電話改成 02-1234-5678", [{ path: "en/index.html", label: "Home" }]), { page: null, why: "none" });
});

const cardsFor = (changes, path = "index.html", pairPath = "en/index.html") => {
  const { index } = buildContext({ path, html: PAGE, pairPath, pairHtml: PAGE_EN, siteText: DATA, pages: PAGES.map((p) => p.path), labelOf });
  return { index, cards: resolveChanges(changes, index, { siteText: DATA, labelOf }) };
};
const TEXTS = { "index.html": PAGE, "en/index.html": PAGE_EN, "js/data.js": DATA };
const idOf = (index, value) => [...index.fields].find(([, f]) => f.value === value)[0];
const listOf = (index, label) => [...index.repeats].find(([, r]) => r.where.includes(label))?.[0];

test("applyCards: texts, news, site values, list entries and papers land in the right files", () => {
  const { index } = cardsFor([]);
  const repeat = [...index.repeats.keys()][0];
  const { cards } = cardsFor([
    { type: "add_item", list: repeat, position: "end", values: ["跨域合作", "和資工系一起做。"] },
    { type: "set_text", field: idOf(index, "我們研究高齡者的認知訓練。"), text: "我們研究高齡者的認知訓練與長照科技。" },
    { type: "set_text", field: idOf(index, "We study cognitive training."), text: "We study cognitive training and care technology." },
    { type: "add_news", date: "2026-12-10", category: "公告", zh: "12/10 停課一次", en: "No class on Dec 10", link: "" },
    { type: "set_site", key: "phone", value: "02-1234-5678" },
    { type: "add_publication", list: "L0", citation: "Sung, C. M. (2026). A new study. Nursing Research, 75(1), 1-9.", bold: "Sung, C. M.", journal: "Nursing Research", url: "" },
    { type: "add_section", block: "cards", after: 0, texts: ["新區塊"], items: [] },
  ]);
  const r = applyCards(cards, TEXTS);
  assert.deepEqual(r.applied.map((x) => x.type), ["set_text", "set_text", "set_site", "add_news", "add_item", "add_publication"]);
  assert.deepEqual(r.skipped.map((x) => [x.type, /編輯器/.test(x.why)]), [["add_section", true]]);
  assert.deepEqual(Object.keys(r.texts).sort(), ["en/index.html", "index.html", "js/data.js"]);

  const zh = r.texts["index.html"];
  assert.ok(zh.includes('<p class="lead">我們研究高齡者的認知訓練與長照科技。</p>'));
  assert.ok(zh.includes("<h3>跨域合作</h3><p>和資工系一起做。</p>"));
  assert.equal((zh.match(/<clipPath[ >]/g) || []).length, 3, "the copied card keeps its SVG element names");
  assert.ok(!/clippath|lineargradient/.test(zh));
  assert.ok(zh.includes("A new study.") && zh.includes("<title>護理 &amp; 創新研究室</title>") && zh.includes("<linearGradient"));
  assert.ok(diffLinesOf(PAGE, zh) <= 6, "a handful of lines, not the page");
  const en = r.texts["en/index.html"];
  assert.ok(en.includes("We study cognitive training and care technology.") && en.includes("A new study."), "the other language's text and paper list too");
  const news = readNews(r.texts["js/data.js"]);
  assert.deepEqual(news.items.map((n) => n.content), ["12/10 停課一次", "新學期開始"]);
  assert.ok(r.texts["js/data.js"].includes('phone: "02-1234-5678"'));
});

test("applyCards: two entries for one list both go in; what no longer fits is skipped with a reason", () => {
  const { index } = cardsFor([]);
  const repeat = [...index.repeats.keys()][0];
  const { cards } = cardsFor([
    { type: "add_item", list: repeat, position: "end", values: ["甲", "一"] },
    { type: "add_item", list: repeat, position: "end", values: ["乙", "二"] },
    { type: "add_publication", list: "L0", citation: "Sung, C. M. (2026). First new study of cognitive training in older adults. Nursing Research, 75(1), 1-9.", bold: "Sung, C. M.", journal: "Nursing Research", url: "" },
    { type: "add_publication", list: "L0", citation: "Sung, C. M. (2026). Second new study of care technology in nursing homes. Nursing Research, 75(2), 10-19.", bold: "Sung, C. M.", journal: "Nursing Research", url: "" },
    { type: "set_text", field: "f999", text: "不存在" },
  ]);
  const r = applyCards(cards, TEXTS);
  assert.deepEqual(r.applied.map((x) => x.type), ["add_item", "add_item", "add_publication", "add_publication"]);
  assert.equal(r.skipped.length, 1);
  assert.ok(r.texts["index.html"].includes("<h3>甲</h3>") && r.texts["index.html"].includes("<h3>乙</h3>"));
  assert.ok(r.texts["index.html"].includes("First new study of cognitive training in older adults.") && r.texts["index.html"].includes("Second new study of care technology in nursing homes."));

  // The page moved on since the assistant read it.
  const moved = applyCards(cardsFor([{ type: "set_text", field: idOf(index, "我們研究高齡者的認知訓練。"), text: "新的一句。" }]).cards, { ...TEXTS, "index.html": PAGE.replace("我們研究高齡者的認知訓練。", "老師剛剛自己改過了。") });
  assert.deepEqual(moved.texts, {});
  assert.match(moved.skipped[0].why, /已經變動/);
});

test("remoteSummary: says what changed, what did not, and how to publish or undo", () => {
  const text = remoteSummary({
    reply: "我把首頁的介紹改長了一點。",
    pageLabel: "首頁",
    applied: [{ title: "修改文字", where: "首頁 › 段落", before: "舊的", after: "新的" }],
    skipped: [{ title: "新增一段內容：卡片", why: "這種修改要看著版面確認，請到編輯器裡做。" }],
    previewUrl: "https://example.test/lab/_draft/abc/",
  });
  assert.match(text, /已改到草稿（還沒公開）/);
  assert.match(text, /「舊的」→「新的」/);
  assert.match(text, /沒有改的：\n・新增一段內容：卡片：/);
  assert.match(text, /預覽：https:\/\/example\.test\/lab\/_draft\/abc\//);
  assert.match(text, /回「發布」就公開；回「還原」取消這次修改。/);
  const none = remoteSummary({ reply: "這句話不在這一頁。", pageLabel: "首頁" });
  assert.match(none, /這次看的是「首頁」/);
  assert.doesNotMatch(none, /發布/);
});
