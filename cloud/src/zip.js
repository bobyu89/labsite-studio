// Store-only ZIP writer (no compression) for "download the whole site".
// File names are flagged UTF-8 so Chinese paths survive on every OS.
import { enc } from "./bytes.js";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function writer(date) {
  const { time, day } = dosDateTime(date);
  const centrals = [];
  let offset = 0;
  function write(f) {
    const name = enc.encode(f.path);
    const data = f.bytes;
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, time, true);
    lv.setUint16(12, day, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, day, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length + data.length;
    if (offset > 0xffffffff || centrals.length > 65534) throw new Error("網站已超過 ZIP 容量。");
    return [local, data];
  }

  function close(comment = "") {
    const text = enc.encode(comment);
    if (text.byteLength > 65535) throw new Error("版本資訊過長。");
    const centralSize = centrals.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22 + text.length);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, centrals.length, true);
    ev.setUint16(10, centrals.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, text.length, true);
    end.set(text, 22);
    return [...centrals, end];
  }
  return { write, close };
}

// Keep only the central directory and the current group of files in memory.
// If reading fails, no directory is written and a verifier will reject the download.
export function zipStream(files, date, comment) {
  async function* parts() {
    const archive = writer(date);
    for await (const file of files) yield* archive.write(file);
    yield* archive.close(comment);
  }
  const chunks = parts();
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() { await chunks.return(); },
  });
}

export function zip(files, date = new Date(), comment = "") {
  const archive = writer(date);
  const parts = [...files.flatMap(archive.write), ...archive.close(comment)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
