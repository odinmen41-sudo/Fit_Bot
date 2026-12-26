import { transport } from "./telegram.mjs";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import assert from "node:assert/strict";
export async function extended(t, send, restart) {
  let id = 1000;
  const say = async (text, re) => {
    let r = await send(++id, text);
    assert.match(r, re, text + " → " + r);
    return r;
  };
  const deliver = async (n, text) => {
    if (process.env.FIT_DELIVER !== String(n)) return;
    const env = parseEnv(readFileSync(".env", "utf8")),
      tg = transport(env.STAGING_BOT_TOKEN);
    const me = await tg("getMe");
    assert.ok(
      me.username === "pavel_ai_fitness_staging_bot" &&
        String(me.id) === env.STAGING_BOT_ID,
    );
    const r = await tg("sendMessage", {
      chat_id: env.OWNER_ID,
      text: "STAGING · синтетический тест 0" + n + "\n" + text,
    });
    assert.ok(r.message_id);
    console.log("delivered", n);
  };
  await t.test(
    "03: program, superset, rest, correction and replay",
    async () => {
      await say("Программа грудь: жим 100 на 5", /Подтверди/);
      await say("Подтверждаю программу", /v1/);
      await say("Программа грудь: жим 105 на 5", /Подтверди/);
      await say("Подтверждаю программу", /v2/);
      await say("Начинаем тренировку груди", /Начали/);
      await say("Суперсет А", /Суперсет/);
      await say("Жим 90 на 3", /270 кг/);
      await say("Исправь последний на 95", /285 кг/);
      await say("Отдых 90 секунд", /90 с/);
      await restart();
      await say("Брусья с противовесом 40 кг, 2 по 10", /противовес 40/);
      await send(id, "Брусья с противовесом 40 кг, 2 по 10");
      await say("Эллипс, 60 минут", /60 мин/);
      const s = await say("Тренировка закончена", /Подходов: 3/);
      assert.match(s, /90 с/);
      assert.match(s, /285 кг/);
      assert.match(s, /суперсет а/);
      await say("Сравни с прошлой тренировкой груди", /Сравнение/);
      await say("Программа грудь v1", /100 на 5/);
      await deliver(3, s);
    },
  );
}
