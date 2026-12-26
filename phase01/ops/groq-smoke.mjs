import { setTimeout as delay } from "node:timers/promises";
import { groqClassifier } from "../groq.mjs";
import { cases } from "./ai-cases.mjs";

let passed = 0, responses = 0, tokens = 0;
const classify = groqClassifier(process.env, async () => (usage) => {
  responses++;
  tokens += usage.input_tokens + usage.output_tokens;
}, 20000);
for (const [label, text, expected, context] of cases) {
  if (responses) await delay(8000);
  try {
    const actual = await classify(text, context);
    console.log(label, actual, actual === expected ? "OK" : "FAIL");
    if (actual === expected) passed++;
  } catch (e) {
    console.error(e.message);
    break;
  }
}
console.log({ passed, responses, tokens });
if (passed !== 15 || responses !== 15) process.exitCode = 1;
