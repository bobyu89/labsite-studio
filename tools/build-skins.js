// The eighteen newer skins share one stylesheet (base.css). The first five
// (人像, 大字, 脈動, 留白, 林間) change only the home page's opening view; the
// next four (夜色, 色塊, 側欄, 圓潤) and the nine after them (框線, 方格, 拼貼,
// 田野, 終端, 圖鑑, 破曉, 繪本, 朱紅) also restyle the menu, the page titles and
// the parts.
// Their site.css is put together here from tools/skins/base.css +
// tools/skins/<id>.css + the motion block every skin carries (copied from the
// template's own css/site.css), so a fix to a shared part is made once:
//   npm run skins
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const SRC = new URL("./skins/", import.meta.url);
const TEMPLATE = new URL("../templates/basic/", import.meta.url);
export const BUILT_SKINS = ["portrait", "wordmark", "pulse", "airy", "grove", "night", "block", "rail", "bloom", "frame", "bento", "mosaic", "field", "terminal", "almanac", "dawn", "storybook", "lacquer"];
export const builtPath = (id) => fileURLToPath(new URL(`labsite/skins/${id}/site.css`, TEMPLATE));

const read = (url) => fs.readFileSync(url, "utf8");

export function buildSkin(id) {
  const own = read(new URL(id + ".css", SRC));
  // The file's opening comment says what the skin is; it leads the result.
  const lead = own.match(/^\/\*[\s\S]*?\*\/\n/);
  if (!lead) throw new Error(id + ".css must open with a comment describing the skin");
  const motion = read(new URL("css/site.css", TEMPLATE)).match(/\/\* motion:start[\s\S]*?\/\* motion:end \*\//);
  if (!motion) throw new Error("css/site.css has no motion block");
  return [
    lead[0].trimEnd(),
    `/* Made by tools/build-skins.js from tools/skins/base.css and ${id}.css. */`,
    "",
    read(new URL("base.css", SRC)).trimEnd(),
    "",
    `/* ------------------------------------------------ this skin: ${id} */`,
    own.slice(lead[0].length).trim(),
    "",
    motion[0],
    "",
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const id of BUILT_SKINS) {
    fs.writeFileSync(builtPath(id), buildSkin(id));
    console.log("wrote", builtPath(id));
  }
}
