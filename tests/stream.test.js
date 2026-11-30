import test from "node:test";
import assert from "node:assert/strict";
import { partialString, readJsonLines } from "../src/site/streamJson.js";

test("partialString: the reply so far, from unfinished JSON", () => {
  assert.equal(partialString('{"reply":"好的，我會', "reply"), "好的，我會");
  assert.equal(partialString('{"reply":"第一行\\n第二', "reply"), "第一行\n第二");
  assert.equal(partialString('{"reply":"他說\\"好\\"", "changes":[', "reply"), '他說"好"', "stops at the closing quote");
  assert.equal(partialString('{"reply":"斜線\\', "reply"), "斜線", "an escape cut in half waits for the rest");
  assert.equal(partialString('{"reply":"\\u4f60\\u597', "reply"), "你", "half a \\u escape waits too");
  assert.equal(partialString('{"changes":[], "re', "reply"), "");
  assert.equal(partialString("", "reply"), "");
});

test("readJsonLines: lines split across chunks, last line without a newline", async () => {
  const chunks = ['{"type":"text","text":"一', '"}\n{"type":"te', 'xt","text":"二"}\n{"type":"done"}'];
  const body = new ReadableStream({
    start(c) {
      for (const x of chunks) c.enqueue(new TextEncoder().encode(x));
      c.close();
    },
  });
  const got = [];
  await readJsonLines(new Response(body), (e) => got.push(e));
  assert.deepEqual(got, [{ type: "text", text: "一" }, { type: "text", text: "二" }, { type: "done" }]);
});
