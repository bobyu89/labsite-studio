// Reads only the stored UTF-8 ZIP format written by LabSite. Never execute or
// render site files in the editor origin. The optional extraction tool uses
// the same reader and writes to a fresh directory only after verification.
import { sha256Hex } from "../../cloud/src/bytes.js";
import { crc32 } from "../../cloud/src/zip.js";

const decoder = new TextDecoder("utf-8", { fatal: true });
const hash = /^[a-f0-9]{64}$/;
const invalid = () => new Error("備份不完整或格式不符。請使用新版 LabSite 下載的原始 ZIP。");
const ensure = (pass) => { if (!pass) throw invalid(); };
const u16 = (view, index) => view.getUint16(index, true);
const u32 = (view, index) => view.getUint32(index, true);

async function read(blob, index, length) {
  ensure(index >= 0 && length >= 0 && index + length <= blob.size);
  const buffer = await blob.slice(index, index + length).arrayBuffer();
  ensure(buffer.byteLength === length);
  return new DataView(buffer);
}
function safePath(path) {
  return path.length <= 400 && !/[\\:\u0000-\u001f]/.test(path) &&
    path.split("/").every((s) => s && !/[. ]$/.test(s) && !/^\.git$/i.test(s) &&
      !/^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
}

async function directory(blob) {
  const offset = Math.max(0, blob.size - 4096);
  const data = await read(blob, offset, blob.size - offset);
  let end = data.byteLength - 22;
  while (end >= 0 && u32(data, end) !== 0x06054b50) end--;
  ensure(end >= 0 && end + 22 + u16(data, end + 20) === data.byteLength);
  const count = u16(data, end + 10);
  const size = u32(data, end + 12);
  const start = u32(data, end + 16);
  ensure(count > 0 && u32(data, end + 4) === 0 && count === u16(data, end + 8) &&
    size <= 16 * 1024 * 1024 && start + size === offset + end);
  let meta;
  try { meta = JSON.parse(decoder.decode(new Uint8Array(data.buffer, end + 22))); }
  catch { throw invalid(); }
  ensure(meta?.format === "LabSite/1" && typeof meta.commit === "string" && hash.test(meta.commit) &&
    typeof meta.tree === "string" && hash.test(meta.tree) && typeof meta.site === "string" &&
    /^[a-z0-9-]{1,40}$/.test(meta.site) && typeof meta.published === "boolean" &&
    Number.isFinite(Date.parse(meta.exportedAt)));
  return { start, count, meta, central: await read(blob, start, size) };
}

export async function verifyArchive(blob) {
  const { start, count, meta, central } = await directory(blob);
  const files = [];
  const entries = [];
  const paths = new Set();
  let index = 0;
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    ensure(index + 46 <= central.byteLength && u32(central, index) === 0x02014b50);
    const crc = u32(central, index + 16);
    const size = u32(central, index + 24);
    const n = u16(central, index + 28);
    ensure(u32(central, index + 8) === 0x0800 && u32(central, index + 20) === size &&
      u32(central, index + 30) === 0 && u32(central, index + 34) === 0 && u32(central, index + 38) === 0 &&
      u32(central, index + 42) === cursor && n > 0 && index + 46 + n <= central.byteLength &&
      size <= 64 * 1024 * 1024 && cursor + 30 + n + size <= start);
    const name = new Uint8Array(central.buffer, index + 46, n);
    const path = decoder.decode(name);
    ensure(safePath(path) && !paths.has(path));
    paths.add(path);
    const local = await read(blob, cursor, 30 + n);
    ensure(u32(local, 0) === 0x04034b50 && u32(local, 6) === 0x0800 && u32(local, 14) === crc &&
      u32(local, 18) === size && u32(local, 22) === size && u32(local, 26) === n &&
      name.every((byte, j) => byte === local.getUint8(30 + j)));
    cursor += 30 + n;
    const bytes = new Uint8Array((await read(blob, cursor, size)).buffer);
    ensure(crc32(bytes) === crc && (path !== "index.html" || size > 0));
    const digest = await sha256Hex(bytes);
    entries.push([path, digest, size]);
    files.push({ path, offset: cursor, size, digest });
    cursor += size;
    index += 46 + n;
  }
  ensure(paths.has("index.html") && index === central.byteLength && cursor === start);
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  ensure(await sha256Hex(JSON.stringify(entries)) === meta.tree);
  return { meta, files };
}
