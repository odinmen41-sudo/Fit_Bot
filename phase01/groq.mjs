import { classifier } from "./intent.mjs";
import { readFileSync, lstatSync } from "node:fs";
import { parseEnv } from "node:util";

export const groqModel = "openai/gpt-oss-120b";

export function groqKey(env) {
  if (env.GROQ_FREE_CONFIRMED !== "1") throw Error("Confirm Groq Free first");
  let key = env.GROQ_API_KEY;
  if (!key) {
    const file = ".fit-local/.env.groq";
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.mode & 0o077) throw Error("Unsafe key file");
    key = parseEnv(readFileSync(file, "utf8")).GROQ_API_KEY;
  }
  if (!/^gsk_[\w-]{25,96}$/.test(key)) throw Error("Missing Groq key");
  return key;
}

export function groqClassifier(env, reserve, timeout = 10000, request = fetch) {
  const key = groqKey(env);
  async function create({ instructions, input, text, max_output_tokens }) {
    const response = await request("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify({
        model: groqModel, temperature: 0, reasoning_effort: "low",
        max_completion_tokens: max_output_tokens,
        messages: [
          { role: "system", content: instructions + " A bare number while waiting is weight. Preserve decimal commas. For unknown return null fields." },
          { role: "user", content: input },
        ],
        response_format: { type: "json_schema", json_schema: {
          name: "intent", strict: true, schema: text.format.schema,
        } },
      }),
    });
    if (!response.ok) throw Error("Groq HTTP " + response.status);
    const { choices, usage, model } = await response.json();
    const choice = choices?.[0];
    const valid = model === groqModel && choices?.length === 1 &&
      choice.finish_reason === "stop" && !choice.message?.refusal &&
      typeof choice.message?.content === "string";
    return {
      status: valid ? "completed" : "incomplete",
      usage: usage && { input_tokens: usage.prompt_tokens, output_tokens: usage.completion_tokens },
      output: valid ? [{ type: "message", content: [{ type: "output_text", text: choice.message.content }] }] : [],
    };
  }
  const classify = classifier({ responses: { create } }, groqModel, 768, reserve);
  return async (...args) => {
    try { return await classify(...args); }
    catch (e) {
      throw Error(/^Groq HTTP \d{3}$/.test(e?.message) ? e.message : "Groq unavailable or invalid response");
    }
  };
}
