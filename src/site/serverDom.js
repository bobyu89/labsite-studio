// A DOM for the page model outside a browser: linkedom, in the tests and on
// the server (遠端修改, cloud/src/remote.js).
//
// page.js predicts the *browser* serialisation when it records the
// original-formatting mappings, and linkedom differs from browsers in a few
// places. Two are patched here to match Chrome/Firefox/Safari:
//   - HTML attribute values: linkedom writes them raw (only `"` escaped);
//     browsers escape `&` → &amp;, U+00A0 → &nbsp;, `"` → &quot;.
//   - Text nodes: linkedom writes U+00A0 as &#160;, browsers as &nbsp;.
// Without this, a page whose links contain `&amp;` or whose footer contains a
// non-breaking space round-trips cleanly in a browser yet not here.
// Valueless attributes keep linkedom's own handling, and <script>/<style>
// bodies are serialised raw by linkedom separately.
//
// What is not patched (SVG tag names are written in lower case, the <title>
// loses its &amp;) is why the server never saves linkedom's output as a whole:
// see merge.js and remoteEdit.js safeEdit.
export function installDom(DOMParser) {
  const scratch = new DOMParser().parseFromString("<html></html>", "text/html");

  const attrProto = Object.getPrototypeOf(scratch.createAttribute("x"));
  if (!attrProto.labsitePatched) {
    const linkedomAttr = attrProto.toString;
    attrProto.toString = function () {
      const value = this.value;
      if (!value) return linkedomAttr.call(this);
      return this.name + '="' + value.replace(/&/g, "&amp;").replace(/ /g, "&nbsp;").replace(/"/g, "&quot;") + '"';
    };
    Object.defineProperty(attrProto, "labsitePatched", { value: true });
  }

  const textProto = Object.getPrototypeOf(scratch.createTextNode("x"));
  if (!textProto.labsitePatched) {
    textProto.toString = function () {
      return this.data.replace(/&/g, "&amp;").replace(/ /g, "&nbsp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    };
    Object.defineProperty(textProto, "labsitePatched", { value: true });
  }

  globalThis.DOMParser = DOMParser;
  return DOMParser;
}
