// Local LabSite Cloud without workerd: runs the real worker code on Node.
//   http://127.0.0.1:8787  editor (../dist) + /api   — signed in as DEV_USER_EMAIL
//   http://127.0.0.1:8788  public sites (published versions)
// Data lives in cloud/.wrangler/node-dev/ (one SQLite file, files included).
// Like production: no R2 (file contents go to D1). Flags:
//   --invite-only   ignore DEV_AUTH; sign in only with invite links
//   --r2            keep file contents in a folder acting as R2
//   --ai-mock       answer the Claude API with canned themes and assistant
//                   proposals (no key needed), to work on the AI UI offline
//   --no-key        with --ai-mock: start without a key, to try 「AI 助手設定」
//   --platform-fake answer the lab platform's siteData() with sample data
//                   (dev/platformFake.js), to try 研究平台同步 without it
//
//   npm run build            (in labsite-studio/, to refresh ../dist)
//   npm --prefix cloud run dev:node
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, normalize } from "node:path";
import { sqliteD1, dirR2 } from "./bindings.js";
import { fakeLabPlatform, SAMPLE_SITE_DATA } from "./platformFake.js";
const flags = new Set(process.argv.slice(2));
import { createApp } from "../src/api.js";
import { serve } from "../src/sites.js";
import { contentType } from "../src/mime.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const state = join(here, "../.wrangler/node-dev");
mkdirSync(state, { recursive: true });
const dist = join(here, "../../dist");

function devVars() {
  const file = join(here, "../.dev.vars");
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((l) => /^\w+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

const ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^[\\/]+/, "");
    if (!path || path.endsWith("/") || path.endsWith("\\")) path += "index.html";
    let file = join(dist, path);
    if (!file.startsWith(dist) || !existsSync(file)) file = join(dist, "index.html"); // SPA fallback
    if (!existsSync(file)) return new Response("先執行 npm run build 產生 dist/", { status: 500 });
    return new Response(readFileSync(file), { headers: { "Content-Type": contentType(file) } });
  },
};

const env = {
  ADMIN_EMAILS: "bobyu89@gmail.com",
  SITE_URL_TEMPLATE: "http://127.0.0.1:8788/{slug}/",
  STUDIO_URL: "http://127.0.0.1:8787",
  DEV_AUTH: "on",
  DEV_USER_EMAIL: "bobyu89@gmail.com",
  ...devVars(),
  ...(flags.has("--invite-only") ? { DEV_AUTH: "off" } : {}),
  DB: sqliteD1(join(state, "labsite.sqlite")),
  ...(flags.has("--r2") ? { BLOBS: dirR2(join(state, "blobs")) } : {}),
  ...(flags.has("--platform-fake") ? { LAB_PLATFORM: fakeLabPlatform((email) => (email.startsWith("nobody") ? null : SAMPLE_SITE_DATA)) } : {}),
  ASSETS,
};
// Canned Messages API reply for --ai-mock: three fixed proposals, one of them
// deliberately too light so the contrast repair path is exercised.
const mockThemes = [
  { name: "清晨病房", rationale: "（模擬回應）淡藍與木色，安靜可信。", research: "#2c6e91", team: "#7a5230", publications: "#3f6b4a", join: "#8a3d3d", ink: "#16191c", wall: "#eef1f2", font: "legible", radius: 4 },
  { name: "研討會海報", rationale: "（模擬回應）高對比的學術配色。", research: "#1d3f73", team: "#a33b2a", publications: "#2f5d50", join: "#5b4b8a", ink: "#111418", wall: "#f1f2f4", font: "scholar", radius: 0 },
  { name: "春日校園", rationale: "（模擬回應）偏淺的綠色會被自動調深。", research: "#8fd19e", team: "#9ecbe8", publications: "#f2b880", join: "#c9a0dc", ink: "#333333", wall: "#f5f7f2", font: "public", radius: 10 },
];
// The assistant's canned answers: picks a proposal from words in the request,
// using the ids the editor sent, so 套用 can be tried end to end.
function mockAssist(body) {
  const last = String(body.messages.at(-1)?.content || "");
  const ask = last.slice(last.lastIndexOf("老師說：") + 4);
  let context = {};
  try {
    context = JSON.parse(last.slice(last.indexOf("<site_context>") + 14, last.indexOf("</site_context>")));
  } catch {
    /* answer without proposals */
  }
  const fields = context.page?.fields || [];
  // 設計規範 commands (design.js): the request starts with 【指令名】.
  const read = /<design_standard>/.test(String(body.system || "")) ? "（已讀設計規範）" : "";
  const cmd = (ask.match(/^【(.+?)】/) || [])[1];
  if (cmd === "評一評")
    return { reply: `（模擬回應）${read}第一印象：標題清楚，但首頁那一句沒有說研究誰 [W-01]。最值得先改：1. 首頁一句話 [W-01] 2. 研究主題寫成問題 [W-02] 3. 連結文字寫出目的地 [I-01]。`, changes: [] };
  if (cmd === "更沉穩")
    return { reply: `（模擬回應）${read}我準備把動態改成「不動」、圓角收小，確認後按套用。`, changes: [{ type: "set_theme", vars: [{ name: "--motion", value: "none" }, { name: "--radius", value: "2px" }], reason: "減少動態與裝飾，讓頁面安靜 [M-03]。" }] };
  if (cmd && fields.length)
    return { reply: `（模擬回應）${read}依「${cmd}」我找到一處可以改，確認後按套用。`, changes: [{ type: "set_text", field: fields[0].id, text: fields[0].text + "（" + cmd + "示範）" }, { type: "set_theme", vars: [{ name: "--motion", value: "none" }], reason: "（這一項不在這個指令的範圍，伺服器會拿掉）" }] };
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const block = (context.blocks || []).find((b) => ask.includes("「" + b.name + "」"));
  if (block)
    return {
      reply: `（模擬回應）我用「${block.name}」寫好了一段，確認後按套用。`,
      changes: [
        {
          type: "add_section",
          block: block.id,
          after: context.page?.selectedSection ?? -1,
          texts: block.texts.map((t, i) => (i === 0 ? "（示範）" + block.name : t.example)),
          items: Array.from({ length: block.defaultItems }, (_, i) => block.itemFields.map((f, j) => (j === 0 ? `示範項目 ${i + 1}` : f.example))),
        },
      ],
    };
  if (/成員|新增一位|加一位/.test(ask) && context.lists?.length) {
    const list = context.lists[0];
    return { reply: "（模擬回應）我準備在清單最後加一筆。", changes: [{ type: "add_item", list: list.id, position: "end", values: list.itemFields.map((f, i) => (i === 0 ? "（示範）新成員" : "")) }] };
  }
  if (/消息/.test(ask))
    return { reply: "（模擬回應）我準備在最新消息加這一則，確認後按套用。", changes: [{ type: "add_news", date: today, category: "公告", zh: "（示範）" + ask.replace(/^.*?[：:]/, "").slice(0, 60), en: "(Demo) News item written by the mock assistant.", link: "" }] };
  if (/電話/.test(ask)) return { reply: "（模擬回應）我準備把電話改成這個號碼。", changes: [{ type: "set_site", key: "phone", value: (ask.match(/[\d-]{7,}/) || ["02-8792-3100"])[0] }] };
  if (/論文/.test(ask) && context.publicationLists?.length)
    return { reply: "（模擬回應）我準備把這篇加到清單最前面。", changes: [{ type: "add_publication", list: context.publicationLists[0].id, citation: "Wang, X. M., & Sung, C. M. (2026). A demo reference from the mock assistant. Journal of Advanced Nursing, 82(3), 1234-1245.", bold: context.publicationLists[0].usualBoldName || "Sung, C. M.", journal: "Journal of Advanced Nursing", url: "https://doi.org/10.1111/jan.99999" }] };
  if (/哪裡/.test(ask)) return { reply: "（模擬回應）論文在「成果發表」那一頁：左邊的頁面清單點「成果發表」，或直接按「＋ 論文」。", changes: [] };
  if (!fields.length) return { reply: "（模擬回應）這一頁沒有可以修改的文字。", changes: [] };
  const marked = ask.match(/標註了 (\d+) 個地方/);
  if (marked) {
    const n = Math.min(Number(marked[1]), fields.length);
    return { reply: "（模擬回應）" + Array.from({ length: n }, (_, i) => `${i + 1}. 已提出修改`).join("；") + "。確認後逐項按套用。", changes: fields.slice(0, n).map((f, i) => ({ type: "set_text", field: f.id, text: f.text + `（標註 ${i + 1}）` })) };
  }
  if (/錯字|潤飾|全部/.test(ask) && fields.length > 1)
    return { reply: "（模擬回應）我找到兩個地方可以改，確認後按套用。", changes: fields.slice(0, 2).map((f) => ({ type: "set_text", field: f.id, text: f.text + "（示範修改）" })) };
  return { reply: "（模擬回應）我準備修改這一段，確認後按套用。", changes: [{ type: "set_text", field: fields[0].id, text: fields[0].text + "（示範修改）" }] };
}
const json = (data) => new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
// --ai-mock also stands in for OpenAI (GPT) and Google (Gemini): any key that looks right works.
const mockOther = async (u, init) => {
  if (u.includes("api.openai.com/v1/models")) return json({ data: [{ id: "gpt-mock-large" }, { id: "gpt-mock-mini" }] });
  if (u.includes("generativelanguage.googleapis.com") && u.includes("/models?"))
    return json({ models: [{ name: "models/gemini-mock-pro", displayName: "Gemini Mock Pro", supportedGenerationMethods: ["generateContent"] }] });
  await new Promise((r) => setTimeout(r, 600));
  const body = JSON.parse(init?.body || "{}");
  if (u.includes("api.openai.com/v1/chat/completions"))
    return json({ choices: [{ message: { content: JSON.stringify(mockAssist({ messages: body.messages })) }, finish_reason: "stop" }] });
  const messages = (body.contents || []).map((c) => ({ role: c.role === "model" ? "assistant" : "user", content: c.parts?.[0]?.text || "" }));
  return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(mockAssist({ messages })) }] }, finishReason: "STOP" }] });
};
const mockFetch = async (url, init) => {
  if (/api\.openai\.com|generativelanguage\.googleapis\.com/.test(String(url))) return mockOther(String(url), init);
  if (!String(url).includes("api.anthropic.com")) return fetch(url, init);
  if (String(url).includes("/v1/models/"))
    return new Response(JSON.stringify({ id: "claude-opus-5-5", type: "model", display_name: "Claude Opus 5.5", created_at: "2026-01-01T00:00:00Z" }), {
      headers: { "Content-Type": "application/json" },
    });
  await new Promise((r) => setTimeout(r, 800));
  const body = JSON.parse(init?.body || "{}");
  const assist = !!body.output_config?.format?.schema?.properties?.changes;
  if (body.output_config?.format?.schema?.properties?.english) {
    const said = String(body.messages?.[0]?.content || "");
    const list = JSON.parse((said.match(/找到的問題（JSON）：(\[.*?\])\n/) || [])[1] || "[]");
    const out = { summary: "（模擬）網站大致完整，先處理下面幾件事就更好了。", items: list.slice(0, 5).map((f) => ({ id: f.id, why: "（模擬）" + f.why })), english: [] };
    return new Response(JSON.stringify({ id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(out) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }), { headers: { "Content-Type": "application/json" } });
  }
  // AI 上網找老師: a canned search that "finds" the live 宋老師 site (read for
  // real afterwards), one page that is someone else, and one invented link
  // that the server must drop.
  if ((body.tools || []).some((t) => t.name === "web_search")) {
    const site = "https://labsite-sites.shiftguard-navicare.workers.dev/sung-lab-website/";
    const results = [
      { type: "web_search_result", url: site, title: "護理創新及專科訓練研究室", encrypted_content: "x", page_age: null },
      { type: "web_search_result", url: site + "pi.html", title: "主持人", encrypted_content: "x", page_age: null },
      { type: "web_search_result", url: "https://www.example.edu.tw/other-person/", title: "同名的另一位老師", encrypted_content: "x", page_age: null },
    ];
    const result = {
      candidates: [
        { url: site + "pi.html", title: "主持人介紹", kind: "faculty", confidence: "high", why: "（模擬）研究室網站上的主持人頁，姓名與系所相符。" },
        { url: site, title: "研究室網站", kind: "lab", confidence: "high", why: "（模擬）主持人自己的研究室網站。" },
        { url: "https://www.example.edu.tw/other-person/", title: "同名的老師", kind: "faculty", confidence: "low", why: "（模擬）同名，但學校不同。" },
        { url: "https://invented.example.org/made-up", title: "不存在", kind: "other", confidence: "high", why: "搜尋結果裡沒有這個網址" },
      ],
      orcid: "0000-0002-1825-0097",
    };
    const content = [
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "mock" } },
      { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: results },
      { type: "text", text: "<result>" + JSON.stringify(result) + "</result>" },
    ];
    return new Response(JSON.stringify({ id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }), { headers: { "Content-Type": "application/json" } });
  }
  if (body.output_config?.format?.schema?.properties?.positions) {
    const p = (zh, en) => ({ zh, en });
    const out = {
      person: { name_zh: "王小明", name_en: "Xiao-Ming Wang", title: p("副教授", "Associate Professor"), department: p("某某大學護理學系", "School of Nursing, Example University") },
      bio: p("（模擬）王小明副教授專長為高齡照護與家庭照顧者支持。", "(Mock) Dr. Wang studies care for older adults and family caregivers."),
      education: [p("2015 某某大學護理學博士", "2015 PhD in Nursing, Example University")],
      positions: [p("2020– 某某大學護理學系副教授", "2020– Associate Professor, Example University")],
      topics: [{ title: p("讓失智長輩在家住得更久", "Ageing in place with dementia"), desc: p("社區介入研究。", "Community-based interventions.") }, { title: p("支持家庭照顧者", "Supporting family caregivers"), desc: p("照顧者負荷與喘息服務。", "Caregiver burden and respite care.") }],
      projects: [{ title: "（模擬）失智家庭照顧者支持方案", funder: "國科會 NSTC 113-2314-B-000-001", years: "2024–2026", role: "主持人" }],
      awards: ["2023 （模擬）優良教師"],
      publications: [
        { authors: ["Wang, X.-M.", "Lin, Y.-T."], year: 2025, title: "(Mock) Caregiver burden in dementia home care", journal: "Journal of Advanced Nursing", volume: "81", issue: "2", pages: "100-110", doi: "" },
        { authors: ["王小明"], year: 2024, title: "（模擬）社區據點的長者健康促進", journal: "護理雜誌", volume: "71", issue: "3", pages: "20-30", doi: "" },
      ],
      contact: { email: "wang@example.edu.tw", phone: "02-1234-5678", office: "護理館 301 室" },
      notes: "（模擬）論文清單只到 2025 年。",
    };
    return new Response(JSON.stringify({ id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(out) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }), { headers: { "Content-Type": "application/json" } });
  }
  if (body.output_config?.format?.schema?.properties?.pack_reason) {
    const said = String(body.messages?.[0]?.content || "");
    const name = (said.match(/研究室中文名稱：(.+)/) || [])[1] || "研究室";
    const topics = ((said.match(/研究主題：(.+)/) || [])[1] || "照護品質、護理教育、數位健康").split(/[、,，\s]+/).filter(Boolean);
    const p = (zh, en) => ({ zh, en });
    const plan = {
      name_en: "(Mock) " + name + " Lab",
      pages: ["index", "research", "members", "publications", "contact"].map((page) => ({ page, keep: true, purpose: "（模擬）" + page + " 頁的用途" })),
      pack: "community",
      pack_reason: "（模擬）社區溫度的語氣親切，適合在社區做研究、招收學生。",
      one_line: "（模擬）我們研究" + topics[0] + "，讓照護更貼近需要的人。",
      style_words: "溫暖的陶土橘與深藍，沉穩可信賴",
      content: {
        lede: p("（模擬）" + name + "：從臨床問題出發的護理研究", "(Mock) Nursing research that starts at the bedside"),
        about_lead: p("（模擬）我們相信好的照護來自好的問題。", "(Mock) Good care starts with good questions."),
        about_1: p("（模擬）研究室關注" + topics.join("、") + "。", "(Mock) We study " + topics.join(", ") + "."),
        about_2: p("（模擬）我們希望研究成果能回到臨床。", "(Mock) We bring findings back to care."),
        research_summary: p(topics.slice(0, 3).join("、"), topics.slice(0, 3).join(", ")),
        join_summary: p("（模擬）歡迎碩博士生加入", "(Mock) Students welcome"),
        research_lede: p("（模擬）以研究支持更好的照護。", "(Mock) Research for better care."),
        areas: [0, 1, 2].map((i) => ({ title: p(topics[i] || "主題" + (i + 1), "Topic " + (i + 1)), desc: p("（模擬）" + (topics[i] || "主題") + "的研究。", "(Mock) Research on topic " + (i + 1) + "."), tags: [1, 2, 3].map((j) => p("關鍵字" + j, "Keyword " + j)) })),
      },
    };
    return new Response(
      JSON.stringify({ id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(plan) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } }),
      { headers: { "Content-Type": "application/json" } },
    );
  }
  if (body.output_config?.format?.schema?.properties?.caption_en) {
    const said = String(body.messages?.[0]?.content?.find((x) => x.type === "text")?.text || "").split("老師寫的：")[1] || "";
    return new Response(
      JSON.stringify({
        id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5",
        content: [{ type: "text", text: JSON.stringify({ category: "活動", zh: "（模擬）本研究室" + said.slice(0, 60), en: "(Mock) Our lab: " + said.slice(0, 60), caption: "（模擬）活動合影", caption_en: "(Mock) Group photo" }) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }
  if (body.output_config?.format?.schema?.properties?.alt_en)
    return new Response(
      JSON.stringify({
        id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5",
        content: [{ type: "text", text: JSON.stringify({ caption: "（模擬）研究室成員合影", alt: "（模擬）多位研究室成員在會議室前排站立合影。", alt_en: "(Mock) Lab members standing together for a group photo." }) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  const props = body.output_config?.format?.schema?.properties || {};
  const said = String(Array.isArray(body.messages?.at(-1)?.content) ? "" : body.messages?.at(-1)?.content || "");
  // 進階功能 (aiExtras.js): canned answers that show what was asked.
  const extra = props.answer
    ? { found: /聯絡|研究|contact|research/i.test(said.split("<visitor_question>")[1] || ""), answer: "（模擬回應）依網站內容，這個研究室的資料請看「聯絡我們」頁。" }
    : props.headline
      ? { headline: "（模擬）研究室最新消息", facebook: "（模擬 Facebook 貼文）我們有一則新消息和大家分享。\n\n#護理研究", linkedin: "（模擬 LinkedIn 貼文）本研究室有新消息。", linkedin_en: "(Mock LinkedIn post) News from our lab.", threads: "（模擬 Threads）研究室新消息。" }
      : props.summary
        ? { summary: "（模擬摘要）本研究室今年依網站所列發表論文並舉辦活動。", highlights: ["（模擬）重點一", "（模擬）重點二", "（模擬）重點三"] }
        : props.items && !props.english
          ? { items: [...said.matchAll(/^(\d+)\. 題目：(.*)$/gm)].map((m) => ({ n: Number(m[1]), news: { zh: `（模擬）本研究室論文《${m[2].slice(0, 30)}》已刊出。`, en: `(Mock) Our paper "${m[2].slice(0, 30)}" has been published.` } })) }
          : null;
  const text = JSON.stringify(extra || (assist ? mockAssist(body) : { themes: mockThemes }));
  if (body.stream) return mockStream(text, body.model);
  return new Response(
    JSON.stringify({
      id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5",
      content: [{ type: "text", text }],
      stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
    }),
    { headers: { "Content-Type": "application/json" } },
  );
};
// 邊寫邊顯示: the answer as server-sent events, a few characters every 40 ms.
function mockStream(text, model) {
  const enc = new TextEncoder();
  const ev = (e) => enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  return new Response(
    new ReadableStream({
      async start(c) {
        c.enqueue(ev({ type: "message_start", message: { id: "msg_mock", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } }));
        c.enqueue(ev({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }));
        for (let i = 0; i < text.length; i += 6) {
          c.enqueue(ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: text.slice(i, i + 6) } }));
          await new Promise((r) => setTimeout(r, 40));
        }
        c.enqueue(ev({ type: "content_block_stop", index: 0 }));
        c.enqueue(ev({ type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 0 } }));
        c.enqueue(ev({ type: "message_stop" }));
        c.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}
// --no-key: leave the key unset, to try the 「AI 助手設定」 page (any sk-ant-… value passes the mock).
if (flags.has("--ai-mock") && !flags.has("--no-key")) env.ANTHROPIC_API_KEY = env.ANTHROPIC_API_KEY || "mock";
const app = createApp(flags.has("--ai-mock") ? { fetchImpl: mockFetch } : {});

function listen(port, handler) {
  createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const request = new Request(`http://${req.headers.host}${req.url}`, {
        method: req.method,
        headers: Object.entries(req.headers).filter(([, v]) => typeof v === "string"),
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
      });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const c of response.body) res.write(c);
      res.end();
    } catch (e) {
      console.error(e);
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(String(e.stack || e));
    }
  }).listen(port, "127.0.0.1", () => console.log(`[labsite-cloud] http://127.0.0.1:${port}`));
}

listen(8787, (request) => app.fetch(request, env));
listen(8788, (request) => serve(request, env, undefined, flags.has("--ai-mock") ? mockFetch : fetch));
console.log(
  env.DEV_AUTH === "on"
    ? `[labsite-cloud] signed in as ${env.DEV_USER_EMAIL}; data in ${state}`
    : `[labsite-cloud] invite links only (node scripts/invite.js <email> --local); data in ${state}`,
);
