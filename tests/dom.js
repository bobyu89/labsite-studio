// Shared DOM setup for page-model tests: linkedom standing in for the
// browser, with the patches the server uses too (src/site/serverDom.js).
import { DOMParser } from "linkedom";
import { installDom } from "../src/site/serverDom.js";

installDom(DOMParser);
export { DOMParser };
