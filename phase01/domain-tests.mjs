import assert from "node:assert/strict";
import { answer } from "./domain.mjs";

export async function domainTests(t, db) {
  const at = new Date("2026-12-22T09:00:00Z");
  const offline = async () => "unknown";
  let mid = 0;
  const send = async (body, owner = 101, date = at, ai = offline) => {
    mid++;
    const row = (
      await db.query(
        `INSERT INTO fit3.inbox(bot,owner,uid,mid,body,at_time,sent)
      VALUES(9,$1,$2,$2,$3,$4,true) RETURNING *`,
        [owner, mid, body, date],
      )
    ).rows[0];
    await db.query("BEGIN");
    try {
      const result = await answer(db, row, ai, "Europe/Moscow");
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  };
  async function all(owner = 101, table = "measurements") {
    return (
      await db.query(
        `SELECT *,to_char(measured AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD HH24:MI') AS local_day
      FROM fit3.${table} WHERE bot=9 AND owner=$1 ORDER BY mid,version`,
        [owner],
      )
    ).rows;
  }
  const tests = [
    ["Сегодня вес 118,2.", 118200],
    ["Сегодня 118.2 кг.", 118200],
    ["Взвесился утром — 117,8.", 117800],
    ["С утра было 117 с половиной.", 117500],
    ["Мой сегодняшний вес составляет 118 килограммов 200 граммов.", 118200],
    ["Зафиксируй 117,9 кг.", 117900],
    ["Вчера весил 119,3.", 119300, "2026-12-21"],
    ["Позавчера было 118,7.", 118700, "2026-12-20"],
    ["Запиши вес за 15 октября — 117,6 кг.", 117600, "2026-10-15"],
    ["Я сегодня легче, вес 116,8.", 116800],
    ["ВЭС: 81,501 кг", 81501],
    ["Севодня 99.02", 99020],
    ["Запишы вес 103кг", 103000],
    ["Вес 80050 граммов", 80050],
    ["вчера в 07:25 вес 113.8 кг", 113800, "2026-12-21 07:25"],
    ["Вес 20", 20000],
    ["Вес 400", 400000],
    ["Вес 83 за 29.02.2024", 83000, "2024-02-29"],
    ["Вес 83 за 2025-01-03", 83000, "2025-01-03"],
    ["3 дня назад вес 101 кг", 101000, "2026-12-19"],
    ["вес за 31 декабря 95 кг", 95000, "2025-12-31"],
    ["весс 81,500 кг", 81500],
    ["вес     82   кг", 82000],
    ["ВЕС 82 КИЛО", 82000],
    ["вешу 96,7", 96700],
  ];
  for (const [text, grams, date = "2026-12-22"] of tests)
    await t.test("save " + text, async () => {
      assert.match(await send(text), /^Записал/);
      const r = (await all()).at(-1);
      assert.equal(r.grams, grams);
      assert.equal(+r.mid, mid);
      assert.equal(r.version, 1);
      assert.equal(r.deleted, false);
      assert.ok(r.local_day.startsWith(date), r.local_day + " != " + date);
    });
  for (const text of [
    "Хочу весить 95 кг.",
    "Моя цель — 100 кг.",
    "Когда я буду весить 90?",
    "Сегодня жим 100 кг.",
    "Купил 2 кг мяса.",
    "Съел 200 граммов творога.",
    "Раньше весил 130 кг.",
    "Представим, что я вешу 110.",
    "Что будет, если я похудею на 10 кг?",
    "Записывать пока не нужно.",
    "Вес 401 кг",
    "Вес за 30.12",
    "Вес за 30",
    "Вес 1118 кг 100 г",
    "Вес №12 99 кг",
    "Вес 19,999 кг",
    "Вес 0 кг",
    "Вес -85 кг",
    "Вес 2.1234 кг",
    "Сегодня 82 кг и 84 кг",
    "Вес 20.1234 кг",
    "Вес 300 г",
    "Вес 80 фунтов",
    "Вчера 0,85 кг",
    "Сегодня 1000 кг",
    "Вес 120 lb",
    "Сегодня вес 80?",
    "Вес 83 кг 1000 г",
    "Вес за 31 февраля 2025 — 82 кг",
    "Вес за 29.02.2025 83",
    "Вчера сегодня 82",
    "Завтра 83 кг",
    "Вес 80 за 26.12.2026",
    "Вес в 25:17 82 кг",
    "Вес в 14:01 82 кг",
    "Вчера в 9:63 85 кг",
    "да",
    "нет",
    "вчера",
    "117,5",
    "а позавчера?",
    "Запиши, что я хочу весить 92",
    "может 90?",
    "/unknown",
    "а".repeat(2200),
  ])
    await t.test("reject " + text.slice(0, 70), async () => {
      const initial = (await all(202)).length;
      await send(text, 202);
      await send("да", 202);
      assert.equal((await all(202)).length, initial);
    });

  await t.test("empty DB", async () =>
    assert.match(await send("Покажи историю", 303), /пока нет/),
  );
  await send("15 октября вес 105 кг", 303);
  await send("28 ноября вес 101 кг", 303);
  await send("Позавчера вес 100 кг", 303);
  await send("Вчера вес 99 кг", 303);
  await send("Сегодня вес 98 кг", 303);
  await send("Сегодня вес 97 кг", 303);
  for (const [text, expected] of [
    ["Сколько я вешу?", /22\.12\.2026 — 97 кг$/],
    ["Какой у меня вес?", /97 кг$/],
    ["Когда я взвешивался последний раз?", /22\.12\.2026/],
    ["Что было вчера?", /21\.12\.2026 — 99 кг$/],
    ["А позавчера?", /100 кг$/],
    ["Вес за вчера", /99 кг$/],
    ["Вес сегодня?", /97 кг/],
    ["Покажи последние пять измерений.", /^([^\n]*\n){4}.*101 кг$/],
    ["Покажи историю за неделю.", /^([^\n]*\n){3}.*100 кг$/],
    ["Как изменился мой вес за месяц?", /-4 кг/],
    ["Насколько я похудел?", /-8 кг/],
    ["Какая средняя масса тела за неделю?", /98,5 кг/],
    ["Какой минимальный вес был в этом месяце?", /минимум 97 кг/],
    ["Есть ли данные за сегодня?", /97 кг\n.*98 кг/],
    ["Динамика за день", /-1 кг/],
    ["Динамика за неделю", /-3 кг/],
    ["Динамика за 30 дней", /-4 кг/],
    ["Динамика с первого измерения", /-8 кг/],
    ["Максимальный вес в этом месяце", /максимум 100 кг/],
    ["История с 28 ноября по 20 декабря", /100 кг\n.*101 кг$/],
    ["История за 7.12.2026", /пока нет/],
    ["Список записей", /№\d+/],
    ["Динамика за вчера", /хотя бы два/],
    ["Динамика за 1 января", /пока нет/],
    ["История с 17 ноября по 15 октября", /Уточни дату/],
    ["/weight", /97 кг$/],
    ["/history", /105 кг$/],
    ["/status", /База на связи/],
    ["/help", /записи/],
  ])
    await t.test("read " + text, async () => {
      assert.match(await send(text, 303), expected);
      assert.equal((await all(303)).length, 6);
    });
  await t.test("pending across read and retained target day", async () => {
    await send("Запиши вес за вчера", 304);
    await send("А сколько было вчера?", 304);
    assert.match(await send("117,5", 304), /Записал.*21.12.2026.*117,5/);
  });
  await t.test("AI extraction uses input literal only", async () => {
    assert.match(
      await send("Прибор показал 97,1", 305, at, async () => "weight"),
      /Записать.*97,1/,
    );
    assert.equal((await all(305)).length, 0);
    await send("да", 305);
    assert.equal((await all(305))[0].grams, 97100);
  });
  await t.test("AI unavailable", async () => {
    assert.match(
      await send("Как дела", 306, at, async () => {
        throw Error("timeout");
      }),
      /AI недоступен/,
    );
    assert.match(await send("Вес 97", 306), /Записал/);
  });
  await t.test("cancel a measurement", async () => {
    await send("На весах 118 ровно.", 307);
    await send("Нет, оставь как было.", 307);
    await send("Да", 307);
    assert.equal((await all(307)).length, 0);
  });
  await t.test("confirmation expiry", async () => {
    await send("На весах 118 ровно.", 308);
    await send("да", 308, new Date(+at + 900000));
    assert.equal((await all(308)).length, 0);
  });
  await t.test("prompt across Moscow New Year expires", async () => {
    await send("Запиши вес", 309, new Date("2026-12-31T20:59:59Z"));
    await send("98", 309, new Date("2026-12-31T21:00:01Z"));
    assert.equal((await all(309)).length, 0);
    assert.match(
      await send("Вчера вес 97", 309, new Date("2026-12-31T21:00:02Z")),
      /31.12.2026/,
    );
  });
  await t.test("confirmation isolation", async () => {
    await send("На весах 118 ровно.", 310);
    await send("да", 311);
    assert.equal((await all(311)).length, 0);
    assert.match(
      await send("/status", 310).then(() => send("да", 310)),
      /Записал.*118 кг/,
    );
  });
  await t.test("conflicting change invalidates pending", async () => {
    await send("На весах 118 ровно.", 312);
    await send("Вес 99", 312);
    await send("да", 312);
    assert.deepEqual(
      (await all(312)).map((r) => r.grams),
      [99000],
    );
  });
  await t.test("topic change invalidates pending", async () => {
    await send("Запиши вес", 313);
    await send("Жим 120 кг", 313);
    await send("98", 313);
    assert.equal((await all(313)).length, 0);
  });
  await t.test("zero delta", async () => {
    await send("Вес 97", 314);
    await send("Вес 97", 314);
    assert.match(await send("динамика", 314), /не изменился/);
  });
  await t.test("undelivered confirmation cannot change data", async () => {
    await send("Вес 90", 317);
    await send("Удали последнюю запись", 317);
    await db.query(
      "UPDATE fit3.inbox SET sent=false WHERE bot=9 AND owner=317 AND mid=$1",
      [mid],
    );
    assert.match(await send("да", 317), /доставку/);
    assert.equal((await all(317))[0].deleted, false);
  });
  const talk = (text) => send(text, 315);
  await talk("Сегодня вес 118,2");
  const first = mid;
  await t.test("confirm correction", async () => {
    assert.match(await talk("Ошибся, 117,2."), /Исправить.*117,2/);
    assert.equal((await all(315))[0].grams, 118200);
    assert.match(await talk("да"), /Исправил.*117,2/);
    assert.equal((await all(315))[0].version, 2);
  });
  await t.test("relative date edit", async () => {
    assert.match(
      await talk("Это было вчера, а не сегодня."),
      /Исправить.*21\.12/,
    );
    await talk("да");
    assert.match(await talk("Что было вчера?"), /117,2/);
  });
  await t.test("no editing foreign key", async () => {
    await send("Вес 99", 316);
    assert.match(await send("Исправь №" + first + " на 75", 316), /записи нет/);
    await send("да", 316);
    assert.equal((await all(315))[0].grams, 117200);
  });
  await t.test("separate correction turns", async () => {
    assert.match(await talk("Я ошибся."), /Какой вес/);
    await talk("Там должно быть 117,3.");
    await talk("да");
    assert.equal((await all(315))[0].grams, 117300);
  });
  await t.test("soft delete", async () => {
    await talk("Удали последнюю запись.");
    await talk("да");
    assert.equal((await all(315))[0].deleted, true);
    assert.match(await talk("/weight"), /пока нет/);
  });
  await t.test("restore", async () => {
    await talk("Верни удалённую запись.");
    await talk("да");
    assert.match(await talk("/weight"), /117,3/);
  });
  await t.test("undo edit", async () => {
    await talk("Исправь последний вес на 118,1.");
    await talk("да");
    assert.match(await talk("/weight"), /118,1/);
    await talk("Отмени последнее действие.");
    await talk("да");
    assert.match(await talk("/weight"), /117,3/);
  });
  await t.test("audit versions", async () => {
    const versions = await all(315, "versions");
    assert.deepEqual(
      versions.map((r) => r.kind),
      ["create", "edit", "edit", "edit", "delete", "restore", "edit", "undo"],
    );
    assert.match(await talk("История изменений"), /версия 8/);
  });
  await t.test("ambiguous targets require id", async () => {
    await talk("Вчера вес 105");
    assert.match(await talk("Удали запись за вчера"), /Какую запись/);
    await talk("да");
    assert.equal((await all(315)).filter((r) => r.deleted).length, 0);
    await talk("Исправь №" + first + " на 97");
    await talk("да");
    assert.deepEqual(
      (await all(315)).map((r) => r.grams),
      [97000, 105000],
    );
  });
  await t.test("stale version check", async () => {
    await talk("Удали последнюю запись");
    await db.query(
      "UPDATE fit3.measurements SET version=version+1 WHERE owner=315 AND bot=9",
    );
    assert.match(await talk("да"), /уже изменилась/);
    await db.query(
      "UPDATE fit3.measurements SET version=version-1 WHERE owner=315 AND bot=9",
    );
  });
}
