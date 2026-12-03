// A DOM for the server (遠端修改): linkedom's build for Workers, with the
// patches the page model needs (src/site/serverDom.js). Loaded only by the
// requests that read a page (`await import("./dom.js")`), so every other
// request starts without it.
import { DOMParser } from "linkedom/worker";
import { installDom } from "../../src/site/serverDom.js";

installDom(DOMParser);
export { DOMParser };
