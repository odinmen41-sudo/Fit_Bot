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
  await t.test("04: observations survive replay and restart", async () => {
    await say("Спал три часа, чувствую себя нормально", /180 мин/);
    await say("Сегодня немного тянет поясницу", /Сохранено/);
    await say("После вчерашней тренировки усталость 7 из 10", /Сохранено/);
    await send(id, "После вчерашней тренировки усталость 7 из 10");
    await say(
      "Пульс 62, давление 120/80, стресс 3, готовность 6, качество сна 5, мышечная болезненность 4",
      /Сохранено/,
    );
    await restart();
    const s = await say(
      "Какие данные о восстановлении у нас есть?",
      /поясницу/,
    );
    assert.equal(s.split("усталость 7").length, 2);
    await say("История тренировок", /поясницу/);
    await deliver(4, s);
  });
  await t.test(
    "05: consent, confirmation after restart, replay, revocation",
    async () => {
      const v = { file_id: "dummy", duration: 4, file_size: 100 };
      await say(v, /согласие/);
      await say("Разрешаю голос Groq", /включено/);
      await say({ ...v, duration: 91 }, /Лимит/);
      await say(v, /Распознано/);
      await restart();
      await say("Подтверждаю голос", /ккал 96|уже записана/);
      await send(id, "Подтверждаю голос");
      await say("Подтверждаю голос", /Нет актуальной/);
      await say("/voiceoff", /отключён/);
      await say(v, /согласие/);
    },
  );
  await t.test(
    "06: verified references, favorite snapshot and goal confirmation",
    async () => {
      await say("Съел 100 г сухой гречки", /ккал 313/);
      await say("Съел 100 г гречки на воде", /ккал 90/);
      await say("Съел 100 г отварной трески", /У \?/);
      await say("Съел 100 г кефира 1%", /ккал 40/);
      await say("Съел 100 г апельсина и 100 г моркови", /ккал 78/);
      await say("Запомни блюдо полдник", /Запомнил/);
      await restart();
      const s = await say("Повтори блюдо полдник", /ккал 78/);
      await send(id, "Повтори блюдо полдник");
      await say("Цель КБЖУ 2100 100 80 245", /подтверждаю цель/);
      await say("Цель КБЖУ?", /2200/);
      await say("Подтверждаю цель", /обновлена/);
      await say("Цель КБЖУ?", /2100/);
      await deliver(6, s);
    },
  );
  await t.test(
    "07: cross-domain summaries, scoped data and offline coach",
    async () => {
      const s = await say("Как прошла моя неделя?", /Факты/);
      for (const part of [
        "Вес:",
        "Тренировки:",
        "Восстановление:",
        "Питание:",
        "180 мин",
        "Остаток",
      ])
        assert.ok(s.includes(part), part);
      await send(id, "Как прошла моя неделя?");
      await restart();
      assert.equal(await say("Сводка за неделю", /Факты/), s);
      await say("Сводка за месяц", /из 30/);
      await say("Как я питаюсь относительно своей цели?", /Остаток/);
      await say("Когда я последний раз тренировал ноги?", /Не нашёл/);
      await say("Что изменилось в моих тренировках?", /Сравнение/);
      const summary = await say(
        "/coach за неделю",
        process.env.FIT_DELIVER === "7" ? /выбор AI/ : /локально/,
      );
      await say("Коуч за день", /локально/);
      await deliver(7, summary);
    },
  );
  await t.test(
    "05: transcript confirmation uses each domain and cancellation",
    async () => {
      const preview = async (text) =>
        say({ file_id: text, duration: 5, file_size: 100 }, /Распознано/);
      const confirm = async (text, re) => {
        await preview(text);
        return say("подтверждаю голос", re);
      };
      await say("Разрешаю голос Groq", /включено/);
      await confirm("Вес 81,5 кг.", /Записал/);
      await confirm("История веса", /81,5/);
      await confirm("Съел 250 г овсянки", /на воде/);
      await confirm("На молоке.", /255/);
      await confirm("Спал 7 часов.", /420 мин/);
      await confirm("Начинаем тренировку ног.", /Начали/);
      await confirm("Жим лежа 60 кг на 8 повторений.", /480 кг/);
      await confirm("Исправь последний на 65.", /520 кг/);
      await preview("Жим лёжа 100 на 6");
      await say("отмена", /отменён/);
      await say("подтверждаю голос", /Нет актуальной/);
      await say("Тренировка закончена", /Подходов: 1/);
      await say("/voiceoff", /отключён/);
    },
  );
}
