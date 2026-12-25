import test from "node:test";
import assert from "node:assert/strict";
import OpenAI from "openai";
import { classifier } from "./intent.mjs";
import { transport } from "./telegram.mjs";

const valid = {
  action: "weight",
  ambiguous: false,
  value: "82,4",
  unit: "кг",
  date: "вчера",
};
const input = "вчера получилось 82,4 кг";
function mock(output, status = "completed", record) {
  return classifier(
    new OpenAI({
      apiKey: "fake",
      maxRetries: 0,
      fetch: async (url, params) => {
        const data = JSON.parse(params.body);
        assert.equal(data.store, false);
        assert.equal(data.text.format.strict, true);
        assert.equal(data.reasoning.effort, "none");
        assert.ok(!data.input.includes("sensitive"));
        return Response.json({
          status,
          usage: { input_tokens: 30, output_tokens: 20 },
          output: [
            {
              type: "message",
              content: [
                {
                  type: "output_text",
                  text:
                    typeof output === "string"
                      ? output
                      : JSON.stringify(output),
                },
              ],
            },
          ],
        });
      },
    }),
    "gpt-6-luna",
    200,
    record,
  );
}
for (const [name, change, expected] of [
  ["actual", {}, "weight"],
  ["ambiguous", { ambiguous: true }, "unknown"],
  ["invented value", { value: "85" }, "unknown"],
  ["absent date", { date: "сегодня" }, "unknown"],
  ["wrong unit", { unit: "грамм" }, "unknown"],
  ["no value", { value: null }, "unknown"],
  ["incomplete decimal", { value: "82," }, "unknown"],
  ["injected data", { action: "delete" }, null],
  ["unrecognized key", { sql: "SELECT" }, null],
  ["nonboolean", { ambiguous: "false" }, null],
  ["missing unit field", { unit: undefined }, null],
  ["numeric instead of literal", { value: 82.4 }, null],
  ["history", { action: "history", value: null }, "history"],
  ["week", { action: "week" }, "week"],
  ["latest", { action: "latest" }, "latest"],
  ["empty field", { date: "" }, "unknown"],
]) {
  test("Responses • " + name, async () => {
    const promise = mock({ ...valid, ...change })(input, {
      owner: "sensitive",
    });
    if (expected === null)
      await assert.rejects(promise, /invalid|unrecognized/i);
    else assert.equal(await promise, expected);
  });
}
test("incomplete status", () =>
  assert.rejects(mock(valid, "incomplete")(input), /Incomplete/));
test("malformed response usage retained", async () => {
  let usage;
  await assert.rejects(
    mock("{", "completed", async () => (u) => {
      usage = u;
    })(input),
    SyntaxError,
  );
  assert.equal(usage.input_tokens, 30);
});
test("input bound before charging", async () =>
  assert.equal(await classifier(null, "fake")("ф".repeat(1001)), "unknown"));
for (const status of [401, 403, 429, 500]) {
  test("AI " + status, () =>
    assert.rejects(
      classifier(
        new OpenAI({
          apiKey: "fake",
          maxRetries: 0,
          fetch: async () =>
            Response.json({ error: { message: "unavailable" } }, { status }),
        }),
        "fake",
      )(input),
      { status },
    ),
  );
}
for (const status of [400, 401, 403, 409, 429, 502]) {
  test("Telegram " + status, () =>
    assert.rejects(
      transport("fake", async () =>
        Response.json(
          { ok: false, error_code: status, parameters: { retry_after: 3 } },
          { status },
        ),
      )("getMe"),
      { permanent: [400, 403].includes(status), retryAfter: 3, status },
    ),
  );
}
test("no URL in errors", () =>
  assert.rejects(
    transport("fake", async (url) => {
      throw Error(url);
    })("getMe"),
    (e) => !e.message.includes("fake"),
  ));
test("photo as multipart", async () => {
  const send = transport("fake", async (url, { body }) => {
    assert.equal(body.get("photo").type, "image/png");
    assert.equal(body.get("chat_id"), "7");
    return Response.json({ ok: true, result: true });
  });
  assert.equal(
    await send("sendPhoto", {
      photo: new Uint8Array([0]),
      chat_id: 7,
      caption: "test",
    }),
    true,
  );
});
