import { groqClassifier } from "../groq.mjs";
import { connect, worker } from "../core.mjs";
import { parseEnv } from "node:util";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import EmbeddedPostgres from "embedded-postgres";
import assert from "node:assert/strict";
export const questions = [
  "Как изменился мой жим за месяц?",
  "А за неделю?",
  "Почему так могло получиться?",
  "Где у меня наиболее заметный прогресс?",
  "Сравни две последние тренировки",
  "Как прошёл текущий тренировочный цикл?",
  "Что можно скорректировать в следующем цикле?",
  "А как это сделать с моим оборудованием?",
  "Расскажи, как лучше отслеживать RPE и RIR",
  "Как я питаюсь на этой неделе?",
  "Хватает ли мне белка относительно моей цели?",
  "А сегодня?",
  "Какие продукты сегодня уже были?",
  "Почему вес мог перестать снижаться?",
  "А если я пропускал замеры?",
  "Как лучше вести дневник восстановления?",
  "Как мне оценивать усталость после тренировки?",
  "Подскажи, как учитывать стресс при анализе сна?",
  "Как мне планировать покупки для рациона?",
  "Объясни простыми словами, зачем нужна разминка",
  "Что такое тренировочный объем?",
  "Приведи пример",
  "А если короче?",
  "Почему нельзя судить по одному замеру веса?",
  "Как лучше отслеживать прогрес в жиме?",
  "Давай обсудим мой рацион. " +
    "Мне важна простота приготовления и планирование покупок. ".repeat(9) +
    "Что посоветуешь?",
  "Коуч, подведи итоги недели",
  "Как правильно записать домашний рецепт и вес готового блюда?",
  "Помоги придумать удобный способ вести записи тренировок",
  "Какие продукты сегодня уже были и как дополнить рацион?",
];
export async function exerciseCoach(t, send, restart) {
  let id = 3000;
  const ask = async (text, re) => {
    let r = await send(++id, text);
    assert.match(r, re);
    return r;
  };
  await t.test("profile confirmation and versioned changes", async () => {
    await ask("Запомни рост 180 см", /да, запомни/);
    await ask("Покажи профиль", /пуст/);
    await ask("Да, запомни", /обновлён/);
    await ask("Запомни рост 181 см", /180 см/);
    await ask("отмена", /Отменил/);
    await restart();
    await ask("Мой профиль", /180 см/);
    await ask("забудь рост", /удалить/);
    await ask("да, запомни", /обновлён/);
    await ask("мой профиль", /пуст/);
  });
}
async function live() {
  const root = mkdtempSync(join(tmpdir(), "coach-"));
  const server = new EmbeddedPostgres({
    databaseDir: join(root, "db"),
    port: 54848,
    user: "postgres",
    password: randomBytes(20).toString("hex"),
    persistent: true,
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  let db = server.getPgClient(),
    calls = 0,
    tokens = 0,
    passed = 0,
    id = 0,
    reply,
    queue = [];
  try {
    await connect(db, 1);
    const ai = groqClassifier(
      parseEnv(readFileSync(".env", "utf8")),
      async () => {
        if (++calls > 30) throw Error();
        return (u) => (tokens += u.input_tokens + u.output_tokens);
      },
      18000,
    );
    let last;
    const generate = ai.generate;
    ai.generate = async (x) => {
      last = await generate(x);
      return last;
    };
    const poll = worker(
      db,
      1,
      7,
      async (m, p) => {
        if (m === "getUpdates") return queue.splice(0);
        reply = p.text;
      },
      ai,
    );
    const send = async (text) => {
      last = null;
      reply = null;
      id++;
      queue.push({
        update_id: id,
        message: {
          date: 1798000000 + id,
          chat: { type: "private", id: 7 },
          from: { id: 7 },
          message_id: id,
          text,
        },
      });
      await poll();
    };
    for (const s of seed) await send(s);
    if (calls) throw Error();
    const subset = process.argv.includes("--recheck")
      ? [1, 5, 10, 11, 12, 20, 28]
      : null;
    for (const [i, s] of questions.entries()) {
      if (subset && !subset.includes(i + 1)) continue;
      if (i) await delay(9000);
      await send(s);
      const ok = !!last && reply?.includes("Предложение");
      if (ok) passed++;
      console.log(
        i + 1,
        ok ? "AI" : last ? "filtered" : "fallback",
        calls,
        tokens,
        JSON.stringify(reply?.slice(-650)),
      );
      if (calls === 1 && !last) break;
    }
    console.log({ calls, passed, tokens });
    if (passed !== (subset?.length ?? questions.length)) process.exitCode = 1;
  } finally {
    await db.end();
    await server.stop();
    rmSync(root, { recursive: true });
  }
}

export const seed = [
  "Запомни оборудование гантели",
  "да, запомни",
  "Запомни питание без молочных продуктов",
  "да, запомни",
  "Вес 82 кг",
  "Цель КБЖУ 2200 120 80 250",
  "Съел 200 г грудки и 150 г риса",
  "Спал 7 часов",
  "Начинаем тренировку груди",
  "Жим лёжа 60 на 8 RPE 7",
  "Тренировка закончена",
  "Начинаем тренировку груди",
  "Жим лёжа 65 на 8 RIR 2",
  "Тренировка закончена",
];

if (import.meta.main && process.argv[2] === "--synthetic-free")
  live().catch(() => {
    console.error("stopped");
    process.exitCode = 1;
  });
