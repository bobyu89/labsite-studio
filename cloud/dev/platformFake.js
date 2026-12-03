// A stand-in for the lab platform's RPC entrypoint (LabSiteBridge), for the
// local dev server (--platform-fake) and the tests. Same contract as the real
// one: siteData(email) → SiteData | null (see cloud/src/platform.js).
//
// fakeLabPlatform(source): source is a SiteData to answer for every email,
// an object { email: SiteData | null }, or a function (email) → SiteData | null.
// The answer is copied each time (like an RPC call would), and every call is
// kept in `.calls`. `.set(next)` swaps the data (to simulate the teacher
// editing the platform).
export function fakeLabPlatform(source) {
  let current = source;
  const calls = [];
  const pick = (email) => {
    if (typeof current === "function") return current(email);
    if (current && current.version === 1) return current;
    return current?.[email] ?? null;
  };
  return {
    calls,
    set(next) {
      current = next;
    },
    async siteData(email) {
      calls.push(email);
      const data = await pick(String(email).toLowerCase());
      return data == null ? null : structuredClone(data);
    },
  };
}

// The fictional demo lab (知行研究室) as the platform would describe it.
export const SAMPLE_SITE_DATA = {
  version: 1,
  generated_at: "2026-12-01T08:00:00.000Z",
  teacher: {
    name: "林知行",
    name_en: "Chih-Hsing Lin",
    title: "教授",
    title_en: "Professor",
    bio: "長期投入慢性病照護與護理教育研究，帶領研究生從臨床問題出發設計研究。（範例資料，來自本機的研究平台替身）",
    bio_en: "Works on chronic illness care and nursing education. (Sample data from the local platform stand-in.)",
    expertise: ["慢性病照護", "護理教育", "遠距照護"],
    expertise_en: ["Chronic illness care", "Nursing education", "Telehealth"],
    education: [
      { period: "2008–2013", text: "美國○○大學 護理學博士（範例）", text_en: "PhD in Nursing, Example University" },
      { period: "2004–2006", text: "國立○○大學 護理學碩士（範例）", text_en: "MSN, Example National University" },
    ],
    experience: [{ period: "2022–", text: "護理學系 教授", text_en: "Professor, School of Nursing" }],
    email_public: "lab@example.edu.tw",
    phone: "02-0000-0000",
    office: "護理館 501",
    orcid: null,
  },
  publications: [
    { id: "pub-demo-1", kind: "journal", kind_label: "期刊論文", title: "Remote follow-up for heart failure patients after discharge: a randomized trial (sample)", authors: "Lin CH, Wang XM, Chen YJ", venue: "Journal of Advanced Nursing", year: 2026, volume: "82", issue: "3", pages: "1201-1212", doi: "10.5555/demo.2026.001", url: null, status: "published", published_on: "2026-10-15" },
    { id: "pub-demo-2", kind: "conference", kind_label: "研討會論文", title: "Clinical reasoning of new graduate nurses in simulation (sample)", authors: "Chen YJ, Lin CH", venue: "International Nursing Research Congress", year: 2025, volume: null, issue: null, pages: null, doi: null, url: null, status: "published", published_on: "2025-07-20" },
  ],
  members: [
    { id: "mem-demo-1", name: "王小明", name_en: "Hsiao-Ming Wang", level: "phd", level_label: "博士生", level_label_en: "PhD Student", research_direction: "心衰竭病人的遠距追蹤", research_direction_en: "Remote follow-up of heart failure patients", joined_year: 2023, graduated_year: null, current: true },
    { id: "mem-demo-2", name: "周新生", name_en: "Hsin-Sheng Chou", level: "master", level_label: "碩士生", level_label_en: "Master's Student", research_direction: "社區長者的跌倒預防", research_direction_en: "Fall prevention for older adults in the community", joined_year: 2026, graduated_year: null, current: true },
  ],
};
