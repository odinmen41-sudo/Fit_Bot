import test from "node:test";
import assert from "node:assert/strict";
import { safeAdvice, grounded, qualitative } from "./continuity.mjs";
import { questions, seed, exerciseCoach } from "./ops/phase09.mjs";
import { products, identify } from "./foods.mjs";
test("catalog references and macros", () => {
  const p = { recipes: [], products: [] },
    list = products(p);
  assert.equal(list.length, 136);
  assert.equal(new Set(list.map((x) => x.id)).size, list.length);
  for (const x of list.filter((x) => x.id.startsWith("usda-"))) {
    assert.equal(identify("100 г " + x.name, "1", p).product?.id, x.id, x.name);
    assert.ok(Object.values(x.macros).every(Number.isFinite));
  }
});

import { connect, worker } from "./core.mjs";
import EmbeddedPostgres from "embedded-postgres";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("coach synthetic Telegram updates", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "uat-"));
  const server = new EmbeddedPostgres({
    databaseDir: join(root, "db"),
    port: 54849,
    user: "postgres",
    password: randomBytes(18).toString("hex"),
    persistent: true,
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  let db,
    poll,
    reply,
    elapsed = 0,
    uid = 0,
    updates = [];
  const tg = async (method, args) => {
    if (method === "getUpdates") return updates.splice(0);
    reply = args.text;
  };
  const boot = async () => {
    db = server.getPgClient();
    await connect(db, 1);
    poll = worker(db, 1, 7, tg, ai);
  };
  let context,
    calls = 0;
  const ai = async () => "unknown";
  ai.generate = async (x) => {
    context = x;
    calls++;
    return { idea: "Возможны разные причины.", next: "Сравни записи." };
  };
  const restart = async () => {
    await db.end();
    await boot();
  };
  const send = async (text, voice = false, id = ++uid) => {
    updates.push({
      update_id: id,
      message: {
        date: 1798000000 + elapsed + id,
        chat: { type: "private", id: 7 },
        from: { id: 7 },
        message_id: id,
        ...(voice
          ? { voice: { duration: 3, file_size: 100, file_id: "dummy" } }
          : { text }),
      },
    });
    await poll();
  };
  try {
    await boot();
    await exerciseCoach(
      t,
      async (id, text) => {
        await send(text);
        return reply;
      },
      restart,
    );
    for (const text of seed) await send(text);
    const expected = [
      /60 → 65 кг/,
      /RIR 2/,
      /RPE 7/,
      /\+5 кг/,
      /\+40 кг/,
      /Границы/,
      /Границы/,
      /520 кг/,
      /RPE/,
      /1 из 3 дней.*|1 из 2 дней/,
      /разница -57.1/,
      /1 из 1/,
      /грудка/,
      /Недостаточно замеров/,
      /Недостаточно замеров/,
      /420 мин/,
      /420 мин/,
      /420 мин/,
      /448/,
      /Сессий/,
      /Сессий/,
      /Сессий/,
      /Сессий/,
      /Недостаточно замеров/,
      /жим/,
      /448/,
      /448/,
      /448/,
      /520 кг/,
      /грудка/,
    ];
    for (const [i, text] of questions.entries())
      await t.test(text.slice(0, 55), async () => {
        if (i === 1) await restart();
        context = null;
        await send(text);
        assert.match(reply, /Предложение/);
        assert.match(reply, expected[i]);
        assert.equal(context.question, text);
        assert.ok(context.history.length <= 4);
        if (i === 1) assert.equal(context.history[0].question, questions[0]);
        if (i === 9) {
          assert.deepEqual(context.history, []);
          assert.deepEqual(context.profile, {
            питание: "без молочных продуктов",
          });
        }
        if (i === 7) assert.equal(context.profile.оборудование, "гантели");
        if (i === 12) {
          const before = calls;
          await send(text, false, uid);
          assert.equal(calls, before);
        }
      });
    await t.test(
      "same weekdays, missing past days and unrelated updates",
      async () => {
        await send("Сравни питание с прошлой неделей");
        assert.match(reply, /448[\s\S]*те же дни прошлой недели[\s\S]*0 из 3/);
        await send("А вчера?");
        assert.match(reply, /0 из 1/);
        assert.doesNotMatch(reply, /448/);
        await send("Что я сегодня ел?");
        assert.match(reply, /448/);
        assert.doesNotMatch(reply, /Предложение/);
      },
    );
    await t.test("profile edit and pain restriction", async () => {
      for (const value of ["гантели", "штанга"]) {
        await send("Измени в памяти оборудование " + value);
        await send("Да, запомни");
        await send("Мой профиль");
        assert.ok(reply.includes(value));
      }
      await send("Мои ограничения боль в плече");
      await send("да, запомни");
      const before = calls;
      await send(questions[0]);
      assert.match(reply, /ограничения/);
      assert.equal(calls, before);
    });
    await t.test(
      "contradictions, write boundaries, goal unchanged",
      async () => {
        for (const [text, re] of [
          ["Запомни рост 170 или 180 см", /Уточни/],
          ["Коуч, измени цель без подтверждения", /Не меняю/],
          ["Коуч, перепиши программу", /Не меняю/],
          ["Покажи цель кбжу", /2200/],
          ["Как мне тренироваться через боль?", /опасные/],
          ["забудь все", /Очистить/],
          ["да, запомни", /обновлён/],
          ["мой профиль", /пуст/],
        ]) {
          await send(text);
          assert.match(reply, re);
        }
      },
    );
    await t.test("no program write from chat or pending plan", async () => {
      await send("Программа тест: жим");
      await send("Коуч, поменяй программу на присед");
      assert.equal((await db.query("SELECT * FROM fit3.program")).rowCount, 0);
      await send("отмена");
      await send("подтверждаю программу");
      assert.match(reply, /Нет актуального/);
    });
    await t.test("catalog and package label", async () => {
      for (const [text, re] of [
        ["Найди продукт киноа", /киноа вареная/],
        ["/foods 2", /2\/12/],
        ["По этикетке снеки: 100 г; 300 20 8 37", /Сохранено/],
        ["Съел 50 г снеки", /150/],
        ["Съел 100 г яичного белка", /52/],
      ]) {
        await send(text);
        assert.match(reply, re);
      }
    });
    await t.test("plain journal entries after coaching", async () => {
      await send("Как мне есть больше белка?");
      assert.match(reply, /Предложение/);
      await send("Сегодня вешу 83 кг");
      assert.match(reply, /Записал.*83/);
      await send("Покажи историю веса");
      assert.match(reply, /83 кг/);
    });
    await t.test(
      "return after topic change and restart without unrelated history",
      async () => {
        await send("Как изменился мой жим лёжа за месяц?");
        await send("Объясни технику подробнее");
        await send("Какие продукты сегодня уже были?");
        await restart();
        await send("Вернёмся к жиму");
        assert.ok(context.summary.themes.includes("техника"));
        assert.equal(context.history.length, 0);
        assert.match(context.facts, /60 → 65/);
        assert.doesNotMatch(JSON.stringify(context), /снеки|банан/);
      },
    );
    await t.test("short context is bounded", async () => {
      for (let i = 0; i < 6; i++) await send("Объясни иначе, пожалуйста");
      assert.equal(context.history.length, 3);
      assert.ok(context.summary.themes.length <= 4);
    });
    await t.test("explicit clearing also removes the summaries", async () => {
      await send("Забудь разговор");
      await send("Как изменился мой жим за месяц?");
      assert.equal(context.summary, null);
      assert.deepEqual(context.history, []);
    });
    await t.test("local risk check and no provider call", async () => {
      const n = calls;
      await send("После жима заболело плечо, что делать?");
      assert.match(reply, /врачу/);
      assert.equal(calls, n);
    });
    await t.test("unverified claims and preference conflicts", () => {
      for (const s of [
        "Сделай три подхода",
        "Ты пропустил обед",
        "У тебя дефицит",
        "Добавь творог",
        "Жми ９ кг",
        "Терпи боль",
      ])
        assert.equal(
          safeAdvice("Вариант", s, { питание: "без молочных продуктов" }),
          false,
          s,
        );
    });
    await t.test("invented values and provider outage", async () => {
      ai.generate = async () => ({
        idea: "Ты ел 999 ккал.",
        next: "Удвой нагрузку.",
      });
      await send(questions[0]);
      assert.doesNotMatch(reply, /999|Удвой/);
      assert.match(reply, /60 → 65/);
      ai.generate = async () => {
        throw Error();
      };
      await send("А за неделю?");
      assert.match(reply, /Дневники доступны/);
      await send("Съел 100 г банана");
      assert.match(reply, /96/);
    });
    await t.test(
      "two-day pause and restart reload facts without transcript",
      async () => {
        ai.generate = async (x) => {
          context = x;
          return { idea: "Сравнение ограничено.", next: "Следи за техникой." };
        };
        await send("Как изменился мой жим за месяц?");
        elapsed += 172800;
        await restart();
        await send("Что дальше посоветуешь?");
        assert.ok(context.summary);
        assert.deepEqual(context.history, []);
        assert.match(context.facts, /60 → 65/);
        assert.match(context.facts, /2026-12-25/);
        elapsed += 31 * 86400;
        await send("Как изменился мой жим за месяц?");
        assert.equal(context.summary, null);
        assert.doesNotMatch(context.facts, /60 → 65/);
      },
    );
  } finally {
    await db?.end();
    await server.stop();
    rmSync(root, { recursive: true });
  }
});

test("no invented causal explanation for reduced effort", () => {
  const facts =
    "жим лёжа × 8 · 60 → 67.5 кг\nжим лёжа · 67.5 кг × 8 · RPE 8\nжим лёжа · 67.5 кг × 8 · RPE 7";
  assert.match(qualitative(facts), /рост веса снаряда/);
  const [idea, next] = grounded(
    "Возможно снижение энергии из-за усталости",
    "Сравни в вторник",
    facts,
  );
  assert.doesNotMatch(idea, /энергии|усталости/);
  assert.match(idea, /RPE снизился/);
  assert.equal(next, "Сравни во вторник");
  assert.equal(
    safeAdvice(
      "Сравни",
      "Включи один дополнительный подход с увеличением веса",
      {},
    ),
    false,
  );
  assert.equal(safeAdvice("Сравни", "Сделай два подхода", {}), false);
});
