// 設計展示廊: what each card shows. A design is a 學術風格包 (layout + colours
// + fonts) applied to the real template, so the picture is the page itself.
import { previewHtml } from "./wizardPreview.js";
import { packTheme } from "./stylePacks.js";

// The pages a visitor of the gallery can look at.
export const GALLERY_PAGES = [
  ["index.html", "首頁"],
  ["research.html", "研究主題"],
  ["members.html", "成員"],
  ["publications.html", "研究成果"],
  ["contact.html", "聯絡"],
];

// What a new site made from this design is created with.
export const designWizard = (pack) => ({ theme: packTheme(pack) });

// One page of the template in this design. → HTML for <iframe srcdoc>, or null.
// tag: when given, the page tells its height to the gallery (how far a card can scroll).
export function designPreview(bundle, pack, page = "index.html", tag = "") {
  const html = bundle ? previewHtml(bundle, { page, skin: pack.skin, wizard: designWizard(pack) }) : null;
  if (!html) return null;
  const report = tag ? `<script>addEventListener("load",function(){parent.postMessage({labsiteShot:${JSON.stringify(tag)},h:document.documentElement.scrollHeight},"*")})</script>` : "";
  return html.replace("</head>", "<style>html{scrollbar-width:none}::-webkit-scrollbar{display:none}</style>" + report + "</head>");
}
