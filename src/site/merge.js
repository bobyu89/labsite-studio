// Line-based three-way merge, for writing a page the server edited.
//
// The server reads pages with a different parser than the browsers the
// editor runs in, and that parser writes a few things differently (SVG tag
// names, the <title>). So the server never saves what its parser wrote:
// it takes only the lines its edit changed and puts them into the original
// file, leaving every other byte as it was (remoteEdit.js safeEdit).

// The hunks that turn `a` into `b`: [{ start, end, lines }], where lines
// replace a[start..end). null when the two differ in more than maxD lines.
export function lineHunks(a, b, maxD = 400) {
  const n = a.length;
  const m = b.length;
  let p = 0;
  while (p < n && p < m && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) s++;
  const A = a.slice(p, n - s);
  const B = b.slice(p, m - s);
  const N = A.length;
  const M = B.length;
  if (!N && !M) return [];
  if (!N || !M) return [{ start: p, end: p + N, lines: B }];

  // Myers' shortest edit script: fast when the two are nearly the same.
  const max = Math.min(N + M, maxD);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && A[x] === B[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= N && y >= M) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;

  const edits = [];
  let x = N;
  let y = M;
  for (let d = found; d > 0; d--) {
    const prev = trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && prev[off + k - 1] < prev[off + k + 1]);
    const pk = down ? k + 1 : k - 1;
    const px = prev[off + pk];
    const py = px - pk;
    edits.push(down ? { at: px, line: B[py] } : { at: px, del: true });
    x = px;
    y = py;
  }
  edits.reverse();

  const hunks = [];
  for (const e of edits) {
    let h = hunks[hunks.length - 1];
    if (!h || h.end !== e.at) hunks.push((h = { start: e.at, end: e.at, lines: [] }));
    if (e.del) h.end++;
    else h.lines.push(e.line);
  }
  return hunks.map((h) => ({ start: h.start + p, end: h.end + p, lines: h.lines }));
}

const sameHunk = (a, b) => a.start === b.start && a.end === b.end && a.lines.length === b.lines.length && a.lines.every((x, i) => x === b.lines[i]);

// Puts the change base → theirs into ours. → { ok: true, text } or
// { ok: false, reason: "different" | "conflict" }. Lines that touch on both
// sides count as a conflict: nothing is guessed.
export function merge3(base, ours, theirs) {
  const A = base.split("\n");
  const mine = lineHunks(A, ours.split("\n"));
  const yours = lineHunks(A, theirs.split("\n"));
  if (!mine || !yours) return { ok: false, reason: "different" };
  const out = [];
  let pos = 0;
  let i = 0;
  let j = 0;
  while (i < mine.length || j < yours.length) {
    const a = mine[i];
    const b = yours[j];
    let h;
    if (a && b && a.start <= b.end && b.start <= a.end) {
      if (!sameHunk(a, b)) return { ok: false, reason: "conflict" };
      h = a;
      i++;
      j++;
    } else if (!b || (a && a.start < b.start)) {
      h = a;
      i++;
    } else {
      h = b;
      j++;
    }
    for (let k = pos; k < h.start; k++) out.push(A[k]);
    for (const line of h.lines) out.push(line);
    pos = h.end;
  }
  for (let k = pos; k < A.length; k++) out.push(A[k]);
  return { ok: true, text: out.join("\n") };
}
