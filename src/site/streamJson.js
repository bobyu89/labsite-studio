// 邊寫邊顯示: the assistant's answer arrives as JSON text a few characters at
// a time. partialString reads one string field out of that unfinished JSON —
// enough to show the reply while the proposals are still being written.

// `raw` is the JSON written so far, e.g. '{"reply":"好的，我會把標題\\n改'.
// → the decoded value of `key` so far ("好的，我會把標題\n改"), or "" if it has not started.
export function partialString(raw, key) {
  const text = String(raw || "");
  const m = new RegExp(`"${key}"\\s*:\\s*"`).exec(text);
  if (!m) return "";
  let out = "";
  for (let i = m.index + m[0].length; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') return out;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = text[i + 1];
    if (next === undefined) return out; // an escape cut in half: wait for the rest
    if (next === "u") {
      const hex = text.slice(i + 2, i + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) return out;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
      continue;
    }
    out += { n: "\n", t: "\t", r: "", b: "", f: "", '"': '"', "\\": "\\", "/": "/" }[next] ?? next;
    i += 1;
  }
  return out;
}

// Reads a response of JSON lines (application/x-ndjson), calling onEvent for each.
export async function readJsonLines(response, onEvent) {
  const reader = response.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
    if (done) break;
  }
  if (buf.trim()) onEvent(JSON.parse(buf.trim()));
}
