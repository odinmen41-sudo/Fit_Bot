import { classifier } from "../intent.mjs";
import { localKey, model, verify } from "./openai-access.mjs";
import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const cases = [
  ["факт", "С утра на весах было 83,2 кг", "weight"],
  ["вчера", "Вчера весил 83.7 кг", "weight"],
  ["опечатка", "Взвесилса, получилось 84,1 кг", "weight"],
  ["уточнение", "82,6", "weight", { waiting: true }],
  ["правка", "Я перепутал, исправь на 82,9 кг", "correct", { hasFocus: true }],
  ["история", "Покажи все замеры веса", "history"],
  ["последнее значение", "Напомни, сколько я весил в последний раз?", "latest"],
  ["неделя", "Как изменился вес за семь дней?", "week"],
  ["смена периода", "А за месяц?", "month", { metric: "динамика" }],
  ["среднее", "Средний вес за неделю?", "average"],
  ["неполный ввод", "Хочу записать вес", "ask"],
  ["цель", "Моя цель — 72 кг", "unknown"],
  ["чужой вес", "Мой знакомый весит 75 кг", "unknown"],
  ["неоднозначность", "То ли 80, то ли 81 кг, не уверен", "unknown"],
  ["смена темы", "Сегодня жим лёжа 90 кг", "unknown", { waiting: true }],
];
const outputLimit = 256;
const budgetMicros = 250000;
const maxInput = 4096;
// Conservative allowance including cache writes at $5/M input and $10/M output.
// No paid calls from the default command, CI or the credential checker.
export async function runCases(client, report) {
  const summary = {
    calls: 0,
    passed: 0,
    input: 0,
    output: 0,
    upperMicros: 0,
    unmetered: false,
  };
  const guarded = {
    responses: {
      create: async (body) => {
        const reserved = maxInput * 5 + outputLimit * 10;
        if (
          summary.calls >= cases.length ||
          summary.upperMicros + reserved > budgetMicros ||
          body.model !== model ||
          body.max_output_tokens !== outputLimit ||
          Buffer.byteLength(JSON.stringify(body)) > maxInput - 512
        )
          throw Error();
        summary.calls++;
        summary.unmetered = true;
        const result = await client.responses.create(body);
        const { input_tokens: i, output_tokens: o } = result.usage || {};
        if (![i, o].every((n) => Number.isSafeInteger(n) && n >= 0))
          throw Error();
        summary.input += i;
        summary.output += o;
        summary.upperMicros += i * 5 + o * 10;
        summary.unmetered = false;
        if (i > maxInput || o > outputLimit) throw Error();
        return result;
      },
    },
  };
  const classify = classifier(guarded, model, outputLimit);
  for (const [name, text, expected, context] of cases) {
    let action;
    try {
      action = await classify(text, { topic: "weight", ...context });
    } catch {
      report({ name, status: "STOP", ...summary });
      return summary;
    }
    const pass = action === expected;
    if (pass) summary.passed++;
    report({ name, expected, action, pass });
  }
  return summary;
}
async function main() {
  console.log(
    model,
    "· 15 синтетических сценариев · до 256 выходных токенов на запрос · без повторов",
  );
  if (process.argv[2] !== "--live") {
    console.log("План без сети. Платных запросов нет.");
    for (const [name, , expected] of cases) console.log(name, expected);
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error();
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer;
  try {
    answer = await rl.question(
      "Разрешить один платный прогон до $0.25 по расчётным тарифам? Введите SOL 0.25 для согласия: ",
    );
  } finally {
    rl.close();
  }
  if (answer !== "SOL 0.25") {
    console.log("Отменено без запросов.");
    return;
  }
  const client = await verify(localKey());
  const s = await runCases(client, (row) => console.log(JSON.stringify(row)));
  console.log(
    JSON.stringify({
      ...s,
      standardUSD: (2 * s.input + 10 * s.output) / 1e6,
      conservativeUSD: s.upperMicros / 1e6,
    }),
  );
  if (s.unmetered)
    console.log(
      "Стоимость последней попытки неизвестна. Сверьте расход в кабинете OpenAI.",
    );
  if (s.passed !== cases.length) process.exitCode = 1;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch(() => {
    console.error("Проверка остановлена. Проверьте доступ к модели.");
    process.exitCode = 1;
  });
