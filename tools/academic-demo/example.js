import { isPagePath, normalizePath } from "../../src/site/source.js";
import { admissionIndex, planAdmissions, taipeiDate } from "../../src/site/admissions.js";

// Only the public starter site, including its section library and style choices.
// Each trial writes into new snapshots, never into this template or another tab.
const bundled = import.meta.glob(
  [
    "../../templates/basic/*.html",
    "../../templates/basic/en/*.html",
    "../../templates/basic/css/*.css",
    "../../templates/basic/js/*.js",
    "../../templates/basic/assets/*.svg",
    "../../templates/basic/labsite/**/*.{json,html,css}",
  ],
  { eager: true, query: "?raw", import: "default" },
);
const template = new Map(Object.entries(bundled).map(([path, text]) => [path.replace("../../templates/basic/", ""), text]));

export function pagesOf(files) {
  return [...files.keys()].filter(isPagePath).map((path) => ({ path, html: files.get(path) }));
}

export function example(expired = false) {
  if (!expired) return template;
  const files = new Map(template);
  const pages = pagesOf(files);
  const yesterday = taipeiDate(new Date(Date.now() - 86400000));
  const old = {
    mode: "status",
    year: yesterday.slice(0, 4),
    masters: "open",
    doctoral: "closed",
    assistant: "omit",
    deadline: yesterday,
  };
  for (const { path, after } of planAdmissions(pages, admissionIndex(pages), old, yesterday)) files.set(path, after);
  return files;
}

export function changesBetween(live, saved) {
  const paths = new Set([...live.keys(), ...saved.keys()]);
  return [...paths]
    .filter((path) => live.get(path) !== saved.get(path))
    .map((path) => ({
      path,
      before: live.get(path),
      after: saved.get(path),
    }));
}

// Same source interface as the editor's folder and cloud backends. The editor
// owns undo and unsaved changes. Publication only switches the visitor snapshot.
export function exampleSource(initial, onSave) {
  let files = initial;
  const get = (path) => {
    const value = files.get(normalizePath(path));
    if (value === undefined) throw new Error("找不到範例檔案 " + path);
    return value;
  };
  const asBlob = (path, value) =>
    typeof value === "string"
      ? new Blob([value], { type: path.endsWith(".svg") ? "image/svg+xml" : "text/plain;charset=utf-8" })
      : value;
  const read = {
    kind: "memory",
    name: "知行研究室",
    offline: true,
    visitor: !onSave,
    writable: !!onSave,
    async readText(path) {
      const value = get(path);
      return typeof value === "string" ? value : value.text();
    },
    async readBlob(path) {
      return asBlob(path, get(path));
    },
    async listPages() {
      return [...files.keys()].filter(isPagePath);
    },
    async listFiles(prefix = "") {
      const folder = normalizePath(prefix);
      return [...files]
        .filter(([path]) => !folder || path.startsWith(folder + "/"))
        .map(([path, value]) => ({ path, size: asBlob(path, value).size }));
    },
  };
  if (!onSave) return read;
  const writeFiles = async (updates) => {
    const next = new Map(files);
    for (const item of updates) {
      const path = normalizePath(item.path);
      if (item.delete) next.delete(path);
      else next.set(path, item.text ?? item.blob);
    }
    files = next;
    onSave(next);
  };
  return {
    ...read,
    writeFiles,
    writeText: (path, text) => writeFiles([{ path, text }]),
    writeBlob: (path, blob) => writeFiles([{ path, blob }]),
  };
}
