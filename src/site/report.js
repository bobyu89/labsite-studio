// 年度成果報告: one year of the lab, read off its own website — the papers
// published that year, the news items dated that year and the current team —
// as a Word file for an evaluation or a project report.
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// groups: publicationEntries() of every publication page; news: readNews().items;
// people: peopleIndex() rows. → what belongs to `year`.
export function reportData({ year, groups = [], news = [], people = [] }) {
  const y = Number(year);
  const publications = groups.map((g) => ({ heading: g.heading, items: g.items.filter((x) => x.year === y) })).filter((g) => g.items.length);
  const events = news.filter((n) => String(n.date || "").startsWith(String(y))).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const byHeading = new Map();
  for (const m of people) {
    if (!m.name) continue;
    const k = m.heading || "成員";
    if (!byHeading.has(k)) byHeading.set(k, []);
    byHeading.get(k).push(m);
  }
  return {
    year: y,
    publications,
    paperCount: publications.reduce((n, g) => n + g.items.length, 0),
    news: events,
    members: [...byHeading].map(([heading, items]) => ({ heading, items })),
    memberCount: people.filter((m) => m.name).length,
  };
}

// What the AI summary is written from (plain text lists).
export const reportLists = (data) => ({
  publications: data.publications.flatMap((g) => g.items.map((x) => x.text)),
  news: data.news.map((n) => `${n.date}（${n.category || "消息"}）${n.content}`),
  members: data.members.flatMap((g) => g.items.map((m) => `${m.name}${m.role ? "（" + m.role + "）" : ""}`)),
});

// → an HTML document Word opens as a .doc.
export function reportWord({ name, data, summary = "", highlights = [] }) {
  const title = `${name} ${data.year} 年度成果報告`;
  const part = (heading, body) => (body ? `<h2>${esc(heading)}</h2>\n${body}` : "");
  const pubs = data.publications
    .map((g) => (data.publications.length > 1 && g.heading ? `<h3>${esc(g.heading)}</h3>` : "") + g.items.map((x, i) => `<p class="ref">${i + 1}. ${x.html}</p>`).join("\n"))
    .join("\n");
  const news = data.news.length
    ? `<table><tr><th>日期</th><th>類別</th><th>內容</th></tr>${data.news.map((n) => `<tr><td class="d">${esc(n.date)}</td><td class="d">${esc(n.category)}</td><td>${esc(n.content)}</td></tr>`).join("")}</table>`
    : "";
  const members = data.members.map((g) => `<p><b>${esc(g.heading)}</b>：${g.items.map((m) => esc(m.name) + (m.role ? `（${esc(m.role)}）` : "")).join("、")}</p>`).join("\n");
  const overview = `<p>論文 ${data.paperCount} 篇・最新消息與活動 ${data.news.length} 則・目前成員 ${data.memberCount} 人</p>`;
  const intro = (summary ? `<p>${esc(summary)}</p>` : "") + (highlights.length ? `<ul>${highlights.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : "");
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
body { font-family: "Times New Roman", "新細明體", serif; font-size: 12pt; line-height: 1.6; }
h1 { font-size: 18pt; } h2 { font-size: 14pt; margin-top: 20pt; } h3 { font-size: 12pt; margin-top: 12pt; }
p.ref { margin: 0 0 6pt 0.5in; text-indent: -0.5in; }
table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #999; padding: 4pt 6pt; vertical-align: top; text-align: left; }
td.d { white-space: nowrap; }
p.note { color: #666; font-size: 10pt; }
</style></head>
<body>
<h1>${esc(title)}</h1>
${overview}
${part("年度摘要", intro)}
${part(`${data.year} 年發表的論文（${data.paperCount} 篇）`, pubs)}
${part(`${data.year} 年的消息與活動（${data.news.length} 則）`, news)}
${part("研究團隊", members)}
<p class="note">本報告由研究室網站的內容整理而成，產生日期 ${new Date().toISOString().slice(0, 10)}。</p>
</body></html>
`;
}
