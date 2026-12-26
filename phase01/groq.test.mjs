import test from "node:test";
import assert from "node:assert/strict";
import { groqClassifier, groqModel } from "./groq.mjs";

const env = { GROQ_API_KEY: "gsk_" + "x".repeat(32), GROQ_FREE_CONFIRMED: "1" };
function mock(value, finish_reason = "stop") {
  return async (url, opts) => {
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(opts.redirect, "error");
    const { model, response_format, messages } = JSON.parse(opts.body);
    assert.equal(model, groqModel);
    assert.equal(response_format.type, "json_schema");
    assert.equal(response_format.json_schema.strict, true);
    assert.equal(response_format.json_schema.schema.additionalProperties, false);
    assert.equal(messages[1].content.includes("private-id"), false);
    const content = JSON.stringify({ action: "correct", ambiguous: false, value, unit: null, date: null });
    return Response.json({ model, choices: [{ finish_reason, message: { content } }],
      usage: { prompt_tokens: 10, completion_tokens: 15 } });
  };
}
test("Groq requires explicit Free confirmation", () => {
  assert.throws(() => groqClassifier({ ...env, GROQ_FREE_CONFIRMED: "0" }), /Free/);
});
test("Groq strict schema, usage and context", async () => {
  let usage;
  const ai = groqClassifier(env, async () => u => { usage = u; }, 500, mock("81"));
  assert.equal(await ai("точнее 81", { hasFocus: true, id: "private-id" }), "correct");
  assert.deepEqual(usage, { input_tokens: 10, output_tokens: 15 });
  assert.equal(await ai("точнее 81"), "unknown");
  assert.equal(await ai("точнее 82", { hasFocus: true }), "unknown");
});
test("Groq rejects truncation and never retries or leaks server errors", async () => {
  await assert.rejects(groqClassifier(env, null, 500, mock("81", "length"))("81"), /invalid/);
  let count = 0;
  const ai = groqClassifier(env, null, 500, async () => {
    count++;
    return new Response("sensitive", { status: 429 });
  });
  await assert.rejects(ai("81"), { message: "Groq HTTP 429" });
  assert.equal(count, 1);
});
