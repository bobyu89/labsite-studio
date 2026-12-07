// What a lab's public site does for its visitors beyond showing pages:
//   招生報名表 — a form on one page; entries go to the teachers' inbox.
//   訪客問答   — a small window where the AI answers from the site's own text.
// Both are added to the page as it is served (like the 免費版 line), so they
// follow the site's plan and settings at once and never touch its files.
// Both take POSTs from the site's own pages only.
//
// settings  form:<siteId> = { on, page, title, intro }     ask:<siteId> = { on, greeting }
import { RepoError, getSettings, setSetting, resolveRef, blobStream, logEvent } from "./repo.js";
import { htmlText } from "./webText.js";
import { aiConfig, aiEnabledFor, pointsLeft } from "./ai.js";
import { aiVisitorAnswer } from "./aiExtras.js";
import { hasFeature } from "../../src/site/plans.js";
import { FEATURE_POINTS } from "../../src/site/aiPoints.js";

const clip = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const parse = (v) => {
  try {
    const r = JSON.parse(v || "null");
    return r && typeof r === "object" ? r : {};
  } catch {
    return {};
  }
};

export const FORM_DEFAULT = { on: false, page: "contact.html", title: "", intro: "" };
export const ASK_DEFAULT = { on: false, greeting: "" };
export const FORM_PER_DAY = 40;
export const ASK_PER_DAY = 60;
const FORM_KEEP = 365 * 24 * 3600 * 1000;

export const cleanForm = (raw) => ({ on: raw?.on === true, page: /^[\w./-]{1,120}\.html?$/.test(String(raw?.page || "")) && !String(raw.page).startsWith("en/") ? String(raw.page) : FORM_DEFAULT.page, title: clip(raw?.title, 40), intro: clip(raw?.intro, 300) });
export const cleanAsk = (raw) => ({ on: raw?.on === true, greeting: clip(raw?.greeting, 120) });

export async function visitorSettings(env, siteId) {
  const rows = await getSettings(env, ["form:" + siteId, "ask:" + siteId]);
  return { form: cleanForm(parse(rows["form:" + siteId])), ask: cleanAsk(parse(rows["ask:" + siteId])) };
}
export const saveForm = (env, siteId, raw, actor) => setSetting(env, "form:" + siteId, JSON.stringify(cleanForm(raw)), actor);
export const saveAsk = (env, siteId, raw, actor) => setSetting(env, "ask:" + siteId, JSON.stringify(cleanAsk(raw)), actor);

/* ------------------------------------------------------- 招生報名表 */
const FORM_TEXT = {
  zh: {
    title: "報名／詢問",
    intro: "對研究室有興趣嗎？留下資料，我們會用 Email 和你聯絡。",
    name: "姓名",
    email: "Email",
    school: "學校或單位",
    role: "你是",
    roles: ["大學部學生", "碩士班學生", "博士班學生", "臨床工作者", "其他"],
    message: "想了解的事，或你的研究興趣",
    agree: (lab) => `我同意「${lab}」為了回覆詢問與招生聯絡，使用我填寫的姓名、Email、學校和留言。資料只有研究室的老師看得到，最多保存一年，不會提供給其他單位；我可以隨時來信要求查閱、更正或刪除。不同意的話無法送出，請改用網站上的聯絡方式。`,
    send: "送出",
    sending: "傳送中…",
    ok: "已經收到，謝謝你。我們會用 Email 和你聯絡。",
    fail: "沒有送出，請稍後再試，或改用網站上的聯絡方式。",
  },
  en: {
    title: "Get in touch",
    intro: "Interested in the lab? Leave your details and we will reply by email.",
    name: "Name",
    email: "Email",
    school: "University or organisation",
    role: "You are",
    roles: ["Undergraduate student", "Master's student", "PhD student", "Clinician", "Other"],
    message: "What you would like to know, or your research interests",
    agree: (lab) => `I agree that ${lab} may use the name, email, affiliation and message I enter here to reply to my enquiry and for recruitment contact. Only the lab's teachers can read it; it is kept for at most one year and not passed to anyone else, and I can ask to see, correct or delete it at any time. Without this consent the form cannot be sent; please use the contact details on this site instead.`,
    send: "Send",
    sending: "Sending…",
    ok: "Received, thank you. We will reply by email.",
    fail: "Not sent. Please try again later, or use the contact details on this site.",
  },
};

// The form, for the page it belongs to. prefix: the site's path on this host.
// 隱私權政策 (legal.js, on the editor host): linked wherever a visitor types something.
export const privacyUrl = (env, lang = "zh") => {
  const studio = String(env?.STUDIO_URL || "").trim().replace(/\/$/, "");
  return /^https?:\/\//.test(studio) ? studio + "/legal/privacy" + (lang === "en" ? "#en" : "#visitors") : "";
};
const privacyLink = (url, lang) =>
  url ? ` <a href="${esc(url)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline">${lang === "en" ? "Privacy policy" : "隱私權政策"}</a>` : "";

export function formHtml({ settings, siteName, lang, prefix, page, privacy = "" }) {
  const t = FORM_TEXT[lang === "en" ? "en" : "zh"];
  const field = "display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:9px 11px;border:1px solid #9a9a96;border-radius:8px;background:#fff;color:#171717;font:inherit";
  const label = "display:block;margin:0 0 14px;font-weight:600";
  const title = lang === "en" ? t.title : settings.title || t.title;
  const intro = lang === "en" ? t.intro : settings.intro || t.intro;
  return `<section data-labsite-form id="labsite-form" lang="${lang === "en" ? "en" : "zh-Hant"}" style="max-width:720px;margin:48px auto;padding:28px 24px;border:1px solid #d6d6d2;border-radius:12px;background:#fff;color:#171717;font:16px/1.7 system-ui,-apple-system,'Noto Sans TC',sans-serif;text-align:left">
<h2 style="margin:0 0 6px;font-size:1.5em;color:inherit">${esc(title)}</h2>
<p style="margin:0 0 20px;color:#4a4a4a">${esc(intro)}</p>
<form novalidate>
<label style="${label}">${t.name} <span aria-hidden="true">*</span><input name="name" required maxlength="80" autocomplete="name" style="${field}"></label>
<label style="${label}">${t.email} <span aria-hidden="true">*</span><input name="email" type="email" required maxlength="200" autocomplete="email" style="${field}"></label>
<label style="${label}">${t.school}<input name="school" maxlength="120" autocomplete="organization" style="${field}"></label>
<label style="${label}">${t.role}<select name="role" style="${field}">${t.roles.map((r) => `<option>${esc(r)}</option>`).join("")}</select></label>
<label style="${label}">${t.message} <span aria-hidden="true">*</span><textarea name="message" required maxlength="2000" rows="5" style="${field}"></textarea></label>
<div aria-hidden="true" style="position:absolute;left:-9999px;top:auto;width:1px;height:1px;overflow:hidden"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
<label style="display:flex;gap:10px;align-items:flex-start;margin:0 0 18px;font-size:.9em;line-height:1.6;color:#333"><input name="agree" type="checkbox" required style="margin-top:5px;flex:none;width:18px;height:18px"><span>${esc(t.agree(siteName))}${privacyLink(privacy, lang)}</span></label>
<button type="submit" style="padding:11px 28px;border:0;border-radius:8px;background:#171717;color:#fff;font:inherit;font-weight:700;cursor:pointer">${t.send}</button>
<p role="status" aria-live="polite" style="margin:14px 0 0;font-weight:600"></p>
</form>
<script>(function(){var s=document.currentScript.parentNode,f=s.querySelector("form"),o=s.querySelector("[role=status]"),b=f.querySelector("button"),t0=Date.now();f.addEventListener("submit",function(e){e.preventDefault();if(!f.reportValidity||!f.reportValidity()){return}var d={};["name","email","school","role","message","website"].forEach(function(k){d[k]=f.elements[k].value});d.agree=f.elements.agree.checked;d.lang=${JSON.stringify(lang === "en" ? "en" : "zh")};d.page=${JSON.stringify(page)};d.t=Date.now()-t0;b.disabled=true;o.textContent=${JSON.stringify(t.sending)};fetch(${JSON.stringify(prefix + "_form")},{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(r){if(r.ok){f.reset();o.textContent=${JSON.stringify(t.ok)};b.remove()}else{o.textContent=r.j.error||${JSON.stringify(t.fail)};b.disabled=false}}).catch(function(){o.textContent=${JSON.stringify(t.fail)};b.disabled=false})})})();</script>
</section>`;
}

// A visitor's entry → stored. Returns { ok } or throws RepoError.
export async function submitForm(env, site, plan, body, now = Date.now()) {
  const lang = body?.lang === "en" ? "en" : "zh";
  const say = (zh, en) => (lang === "en" ? en : zh);
  const { form } = await visitorSettings(env, site.id);
  if (!form.on || !hasFeature(plan, "forms")) throw new RepoError(404, say("這個表單目前沒有開放。", "This form is closed."));
  // Filled in by a script (hidden field), or sent faster than a person types: accept and drop.
  if (clip(body?.website, 10) || !(Number(body?.t) >= 2500)) return { ok: true };
  const entry = { name: clip(body?.name, 80), email: clip(body?.email, 200).toLowerCase(), school: clip(body?.school, 120), role: clip(body?.role, 40), message: clip(body?.message, 2000), page: clip(body?.page, 120) };
  if (!entry.name) throw new RepoError(400, say("請填姓名。", "Please enter your name."));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email)) throw new RepoError(400, say("Email 格式不正確。", "Please check the email address."));
  if (entry.message.length < 5) throw new RepoError(400, say("請寫下想了解的事。", "Please write a message."));
  if (body?.agree !== true) throw new RepoError(400, say("請先勾選同意，才能送出。", "Please tick the consent box."));
  const day = await env.DB.prepare("SELECT COUNT(*) AS n FROM form_entries WHERE site_id = ? AND created_at > ?").bind(site.id, now - 24 * 3600 * 1000).first();
  if (Number(day?.n || 0) >= FORM_PER_DAY) throw new RepoError(429, say("今天收到的表單太多了，請明天再試，或改用網站上的聯絡方式。", "Too many entries today. Please try tomorrow, or use the contact details on this site."));
  const same = await env.DB.prepare("SELECT 1 AS x FROM form_entries WHERE site_id = ? AND email = ? AND message = ? AND created_at > ?").bind(site.id, entry.email, entry.message, now - 600_000).first();
  if (!same)
    await env.DB.prepare("INSERT INTO form_entries (site_id, created_at, name, email, school, role, message, page, lang) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(site.id, now, entry.name, entry.email, entry.school, entry.role, entry.message, entry.page, lang)
      .run();
  return { ok: true };
}

export async function formEntries(env, siteId) {
  const { results } = await env.DB.prepare("SELECT id, created_at, name, email, school, role, message, page, lang, read_at FROM form_entries WHERE site_id = ? ORDER BY created_at DESC LIMIT 300").bind(siteId).all();
  return results.map((r) => ({ id: r.id, at: r.created_at, name: r.name, email: r.email, school: r.school || "", role: r.role || "", message: r.message, page: r.page || "", lang: r.lang || "zh", read: !!r.read_at }));
}
export const markEntry = (env, siteId, id, read, now = Date.now()) => env.DB.prepare("UPDATE form_entries SET read_at = ? WHERE site_id = ? AND id = ?").bind(read ? now : null, siteId, id).run();
export const deleteEntry = (env, siteId, id) => env.DB.prepare("DELETE FROM form_entries WHERE site_id = ? AND id = ?").bind(siteId, id).run();
// Unread entries per site: Map(siteId → n).
export async function unreadForms(env) {
  const { results } = await env.DB.prepare("SELECT site_id, COUNT(*) AS n FROM form_entries WHERE read_at IS NULL GROUP BY site_id").all();
  return new Map(results.map((r) => [r.site_id, Number(r.n)]));
}
// Entries are kept for a year (the form says so).
export const purgeForms = (env, now = Date.now()) => env.DB.prepare("DELETE FROM form_entries WHERE created_at < ?").bind(now - FORM_KEEP).run();

/* ---------------------------------------------------------- 訪客問答 */
const ASK_TEXT = {
  zh: { open: "問問這個研究室", title: "問問這個研究室", hello: "你好！可以問我關於這個研究室的問題，例如研究主題、怎麼聯絡。", hint: "AI 依本網站內容回答，可能有誤；請不要輸入個人資料，問題會被記錄以改善網站。", ph: "輸入問題…", send: "送出", wait: "正在找答案…", fail: "現在沒辦法回答，請稍後再試。", close: "關閉" },
  en: { open: "Ask about this lab", title: "Ask about this lab", hello: "Hello! Ask me about this lab — its research, how to get in touch.", hint: "Answers come from an AI reading this website and may be wrong. Please do not enter personal data; questions are recorded to improve the site.", ph: "Type a question…", send: "Send", wait: "Looking…", fail: "No answer right now. Please try again later.", close: "Close" },
};

// The floating window, for every page of the site.
export function askHtml({ settings, lang, prefix, privacy = "" }) {
  const t = ASK_TEXT[lang === "en" ? "en" : "zh"];
  const hello = lang === "en" ? t.hello : settings.greeting || t.hello;
  const font = "font:15px/1.6 system-ui,-apple-system,'Noto Sans TC',sans-serif";
  return `<div data-labsite-ask lang="${lang === "en" ? "en" : "zh-Hant"}" style="position:fixed;right:16px;bottom:16px;z-index:2147483000;${font};color:#171717">
<button type="button" data-open aria-expanded="false" style="padding:12px 18px;border:0;border-radius:999px;background:#171717;color:#fff;font:inherit;font-weight:700;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25)">${esc(t.open)}</button>
<section data-panel hidden role="dialog" aria-label="${esc(t.title)}" style="width:min(360px,calc(100vw - 32px));max-height:min(520px,calc(100vh - 32px));display:flex;flex-direction:column;border:1px solid #cfcfcb;border-radius:14px;background:#fff;box-shadow:0 12px 40px rgba(0,0,0,.28);overflow:hidden">
<header style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 14px;background:#171717;color:#fff"><strong>${esc(t.title)}</strong><button type="button" data-close aria-label="${esc(t.close)}" style="border:0;background:none;color:#fff;font:inherit;font-size:20px;line-height:1;cursor:pointer;padding:2px 6px">×</button></header>
<div data-log aria-live="polite" style="flex:1;overflow:auto;padding:12px 14px;display:flex;flex-direction:column;gap:8px"><p style="margin:0;padding:8px 12px;border-radius:10px;background:#f1f1ef">${esc(hello)}</p></div>
<p style="margin:0;padding:0 14px 8px;font-size:12px;line-height:1.5;color:#555">${esc(t.hint)}${privacyLink(privacy, lang)}</p>
<form style="display:flex;gap:6px;padding:10px;border-top:1px solid #e2e2e0"><input name="q" required maxlength="300" autocomplete="off" aria-label="${esc(t.ph)}" placeholder="${esc(t.ph)}" style="flex:1;min-width:0;padding:9px 11px;border:1px solid #9a9a96;border-radius:8px;font:inherit;background:#fff;color:#171717"><button type="submit" style="padding:9px 14px;border:0;border-radius:8px;background:#171717;color:#fff;font:inherit;font-weight:700;cursor:pointer">${esc(t.send)}</button></form>
</section>
<script>(function(){var r=document.currentScript.parentNode,o=r.querySelector("[data-open]"),p=r.querySelector("[data-panel]"),l=r.querySelector("[data-log]"),f=r.querySelector("form"),i=f.elements.q,b=f.querySelector("button");p.style.display="none";function show(v){p.hidden=!v;p.style.display=v?"flex":"none";o.style.display=v?"none":"";o.setAttribute("aria-expanded",v?"true":"false");if(v){i.focus()}else{o.focus()}}o.addEventListener("click",function(){show(true)});r.querySelector("[data-close]").addEventListener("click",function(){show(false)});r.addEventListener("keydown",function(e){if(e.key==="Escape"&&!p.hidden){show(false)}});function say(t,me){var e=document.createElement("p");e.textContent=t;e.style.cssText="margin:0;padding:8px 12px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;"+(me?"background:#171717;color:#fff;align-self:flex-end":"background:#f1f1ef");l.appendChild(e);l.scrollTop=l.scrollHeight;return e}f.addEventListener("submit",function(e){e.preventDefault();var q=i.value.trim();if(q.length<2){return}say(q,true);i.value="";b.disabled=true;var w=say(${JSON.stringify(t.wait)});fetch(${JSON.stringify(prefix + "_ask")},{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({q:q,lang:${JSON.stringify(lang === "en" ? "en" : "zh")}})}).then(function(x){return x.json()}).then(function(j){w.textContent=j.answer||j.error||${JSON.stringify(t.fail)}}).catch(function(){w.textContent=${JSON.stringify(t.fail)}}).then(function(){b.disabled=false;l.scrollTop=l.scrollHeight;i.focus()})})})();</script>
</div>`;
}

// The published pages in the visitor's language, as plain text.
async function siteText(env, site, lang) {
  const { tree } = await resolveRef(env, site, "published");
  const pages = [...tree.keys()].filter((p) => /\.html?$/i.test(p) && !p.startsWith("labsite/") && p !== "404.html");
  const mine = pages.filter((p) => (lang === "en" ? p.startsWith("en/") : !p.startsWith("en/")));
  const use = (mine.length ? mine : pages).sort((a, b) => (a.endsWith("index.html") ? -1 : 0) - (b.endsWith("index.html") ? -1 : 0) || a.localeCompare(b)).slice(0, 30);
  const parts = [];
  let total = 0;
  for (const path of use) {
    const stream = await blobStream(env, tree.get(path).hash);
    if (!stream) continue;
    const text = htmlText(await new Response(stream).text()).slice(0, 12000);
    if (total + text.length > 60000) break;
    total += text.length;
    parts.push(`## ${path}\n${text}`);
  }
  return parts.join("\n\n");
}

// A visitor's question → { answer }. Limits come back as an answer, not an error page.
export async function answerVisitor(env, site, plan, body, fetchImpl, now = Date.now()) {
  const lang = body?.lang === "en" ? "en" : "zh";
  const say = (zh, en) => ({ answer: lang === "en" ? en : zh });
  const { ask } = await visitorSettings(env, site.id);
  if (!ask.on || !hasFeature(plan, "ask")) throw new RepoError(404, "這個功能目前沒有開放。");
  const q = clip(body?.q, 300);
  if (q.length < 2) throw new RepoError(400, lang === "en" ? "Please type a question." : "請輸入問題。");
  const busy = say("今天的問答額度用完了，請明天再問，或直接用網站上的聯絡方式。", "The daily limit for questions has been reached. Please ask again tomorrow, or use the contact details on this site.");
  const day = await env.DB.prepare("SELECT COUNT(*) AS n FROM events WHERE site_id = ? AND kind = 'ai_ask' AND created_at > ?").bind(site.id, now - 24 * 3600 * 1000).first();
  if (Number(day?.n || 0) >= ASK_PER_DAY) return busy;
  const config = await aiConfig(env);
  if (!aiEnabledFor(config, site.id)) return say("問答功能目前沒有開啟。", "This feature is not available right now.");
  try {
    await pointsLeft(env, site, config, plan);
  } catch {
    return busy;
  }
  const r = await aiVisitorAnswer(env, { question: q, lang, siteText: await siteText(env, site, lang), name: site.name }, fetchImpl, config.key);
  await logEvent(env, site.id, "ai_ask", null, "visitor", (r.found ? "" : "〔網站沒寫〕") + q.slice(0, 200), now, FEATURE_POINTS.ai_ask);
  return { answer: r.answer };
}

// What visitors asked lately, for the teacher: [{ at, q, found }].
export async function askedQuestions(env, siteId) {
  const { results } = await env.DB.prepare("SELECT created_at, detail FROM events WHERE site_id = ? AND kind = 'ai_ask' ORDER BY created_at DESC LIMIT 100").bind(siteId).all();
  return results.map((r) => ({ at: r.created_at, found: !String(r.detail || "").startsWith("〔網站沒寫〕"), q: String(r.detail || "").replace(/^〔網站沒寫〕/, "") }));
}
