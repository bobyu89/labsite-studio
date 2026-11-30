// AI 點數: AI use is counted in points, not requests. One point is roughly
// NT$1 of AI cost, so a stronger model or a heavier feature uses more points.
// The daily cap per site, the build invitation and the plans (pricing.html)
// are all in points. Shared by the server and the editor.
import { modelCatalog } from "./aiModels.js";

// Features that always cost the same.
export const FEATURE_POINTS = {
  ai_news: 1, // 活動快報
  ai_photo: 1, // 照片說明、替代文字
  ai_theme: 2, // AI 配色
  ai_health: 2, // 網站體檢的 AI 說明
  ai_plan: 4, // 建立網站精靈：規劃
  ai_wizard_theme: 2, // 建立網站精靈：配色
  ai_import: 10, // 從我的資料帶入（履歷、整站讀取）
  ai_search: 15, // AI 上網找老師（網路搜尋）
  ai_social: 2, // 社群貼文
  ai_report: 4, // 年度成果報告的摘要
  ai_papers: 2, // 新論文的消息草稿（每次檢查到新論文）
  ai_ask: 1, // 訪客問答（每個問題）
};

// AI 助手: by model. Claude by its own weight; GPT / Gemini by the tier the admin set.
const CLAUDE_POINTS = { "claude-fable-5-2": 8, "claude-opus-5-5": 4, "claude-sonnet-5-5": 2, "claude-haiku-5-5": 1 };
const TIER_POINTS = { 1: 1, 2: 2, 3: 4, 4: 8 };
export function assistPoints(modelKey, choice) {
  if (CLAUDE_POINTS[modelKey]) return CLAUDE_POINTS[modelKey];
  const m = modelCatalog(choice)[modelKey];
  return m ? TIER_POINTS[m.tier] || 2 : 4;
}

// Events logged before points existed count as the feature's usual weight.
export const LEGACY_POINTS = { ...FEATURE_POINTS, ai_assist: 4 };

export const DAILY_POINTS = 80; // per site per day, unless the admin changes it
export const BUILD_POINTS = 120; // per build invitation (the wizard)

// For the settings page and the manual: what uses how many points.
export const POINT_TABLE = [
  ["AI 助手：Claude Haiku 5.5", 1],
  ["AI 助手：Claude Sonnet 5.5", 2],
  ["AI 助手：Claude Opus 5.5", 4],
  ["AI 助手：Claude Fable 5.2", 8],
  ["AI 助手：GPT、Gemini（快速／一般／強／最強）", "1／2／4／8"],
  ["活動快報、照片說明", 1],
  ["AI 配色、網站體檢", 2],
  ["建立網站精靈（每次規劃）", 4],
  ["社群貼文、新論文的消息草稿", 2],
  ["年度成果報告的摘要", 4],
  ["訪客問答（每個問題）", 1],
  ["從我的資料帶入", 10],
  ["AI 上網找老師", 15],
];
