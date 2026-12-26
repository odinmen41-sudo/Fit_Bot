import assert from "node:assert/strict";
import { worker } from "./core.mjs";
import { classifier } from "./intent.mjs";

export async function conversations(t, db, reopen) {
  let seq = 0,
    owner,
    incoming,
    responses,
    fakeAction,
    calls,
    poll,
    replay;
  const bot = 51;
  const sql = async () =>
    (
      await db.query(
        "SELECT grams FROM fit3.measurements WHERE bot=$1 AND owner=$2 AND NOT deleted ORDER BY measured,mid",
        [bot, owner],
      )
    ).rows.map((r) => r.grams);
  const fake = classifier(
    {
      responses: {
        create: async (request) => {
          calls++;
          assert.equal(request.model, "gpt-6.2-sol");
          assert.equal(request.text.format.strict, true);
          assert.equal(request.store, false);
          const data = JSON.parse(request.input);
          assert.ok(!("owner" in data));
          if (!fakeAction) throw Error("offline");
          const payload = {
            action: fakeAction,
            ambiguous: false,
            value: data.text.match(/\d+[.,]\d+/)?.[0] ?? null,
            unit: null,
            date: null,
          };
          return {
            status: "completed",
            output: [
              {
                type: "message",
                content: [
                  { type: "output_text", text: JSON.stringify(payload) },
                ],
              },
            ],
          };
        },
      },
    },
    "gpt-6.2-sol",
  );
  const make = () =>
    worker(
      db,
      bot,
      owner,
      async (method, args) => {
        if (method === "getUpdates") return incoming.splice(0);
        assert.equal(args.chat_id, owner);
        responses.push(args.text);
      },
      fake,
    );
  async function say(body, expected) {
    seq++;
    replay = {
      update_id: seq,
      message: {
        message_id: seq,
        chat: { type: "private", id: owner },
        from: { id: owner },
        date: 1798000000 + seq,
        text: body,
      },
    };
    incoming.push(replay);
    await poll();
    assert.match(responses.at(-1), expected, body + " → " + responses.at(-1));
  }
  let index = 0;
  async function scenario(label, run, expectedCalls = 0) {
    await t.test("01C " + label, async () => {
      owner = 500 + ++index;
      calls = 0;
      fakeAction = null;
      incoming = [];
      responses = [];
      poll = make();
      await run();
      assert.equal(calls, expectedCalls);
    });
  }
  await scenario("разговорная запись", async () => {
    await say("Слушай, взвесилса утром — 82,6 кг", /Записал.*82,6/);
    assert.deepEqual(await sql(), [82600]);
  });
  await scenario("уточнение даты", async () => {
    await say("Давай запишем вес", /Сколько/);
    await say("Лучше за вчера", /22.12/);
    await say("81,4", /Записал.*22.12.*81,4/);
  });
  await scenario("опечатка в истории", async () => {
    await say("вчера вес 83", /Записал/);
    await say("Глянь истроию за неделю", /83 кг/);
  });
  await scenario("ссылка на факт", async () => {
    await say("вес 81", /Записал/);
    await say("вес 82", /Записал/);
    await say("Поправь его на 82,1", /Исправить.*82,1/);
    assert.deepEqual(await sql(), [81000, 82000]);
    await say("да", /Исправил/);
    assert.deepEqual(await sql(), [81000, 82100]);
  });
  await scenario("относительная дата", async () => {
    await say("Две недели назад весил 92 кг", /09.12.2026/);
    await say("Вес 90", /Записал/);
    await say("Как изменился вес за неделю?", /хотя бы два/);
    await say("А за месяц?", /-2 кг/);
  });
  await scenario("среднее за другой период", async () => {
    await say("10 дней назад вес 90", /Записал/);
    await say("Вес 80", /Записал/);
    await say("Средний вес за неделю", /Средний вес 80 кг/);
    await say("За месяц?", /Средний вес 85 кг/);
  });
  await scenario("неоднозначность", async () => {
    await say("Вес 82,1 или 82,2", /одно точное/);
    await say("Да", /нечего/);
    assert.deepEqual(await sql(), []);
  });
  await scenario("смена темы", async () => {
    await say("Запиши вес", /Сколько/);
    await say("Поговорим о другом", /отменено/);
    await say("93", /Уточни/);
    assert.deepEqual(await sql(), []);
  });
  await scenario("рестарт PostgreSQL с ожиданием", async () => {
    await say("Запиши вес", /Сколько/);
    db = await reopen();
    poll = make();
    await say("81,7", /Записал/);
    assert.deepEqual(await sql(), [81700]);
  });
  await scenario("отмена правки", async () => {
    await say("Вес 88", /Записал/);
    await say("Опечатался, 87", /Исправить/);
    await say("нет", /Отменил/);
    assert.deepEqual(await sql(), [88000]);
  });
  await scenario("дубликат", async () => {
    await say("Вес 88", /Записал/);
    incoming.push(replay);
    await poll();
    assert.equal(responses.length, 1);
    assert.deepEqual(await sql(), [88000]);
  });
  await scenario("план не факт", async () => {
    await say("Хочу весить 70", /не записываю/);
    assert.deepEqual(await sql(), []);
  });
  await scenario("контекст после чтения", async () => {
    await say("Запиши вес", /Сколько/);
    await say("А вчеря?", /пока нет/);
    await say("83", /Записал/);
  });
  await scenario("нет данных", async () => {
    await say("Напомни, что по весу?", /пока нет/);
  });
  await scenario("два дня назад", async () => {
    await say("Два дня назад вес 83", /21.12/);
    await say("А позавчера?", /83 кг/);
  });
  await scenario(
    "сбой API",
    async () => {
      await say("Прибор выдал 83,7", /AI недоступен/);
      assert.deepEqual(await sql(), []);
      await say("Вес 83,7", /Записал/);
    },
    1,
  );
  await scenario(
    "mock AI запись по подтверждению",
    async () => {
      fakeAction = "weight";
      await say("Показание прибора 81,7", /Записать/);
      assert.deepEqual(await sql(), []);
      await say("да", /Записал/);
      assert.deepEqual(await sql(), [81700]);
    },
    1,
  );
  await scenario(
    "mock AI правка",
    async () => {
      await say("Вес 83", /Записал/);
      fakeAction = "correct";
      await say("Ой, на самом деле 83,2", /Исправить/);
      await say("да", /Исправил/);
      assert.deepEqual(await sql(), [83200]);
    },
    1,
  );
  await scenario(
    "mock AI история",
    async () => {
      await say("Вес 97", /Записал/);
      fakeAction = "history";
      await say("Перечисли мои замеры", /97 кг/);
    },
    1,
  );
  await scenario(
    "mock AI уточнение",
    async () => {
      fakeAction = "ask";
      await say("Хватит гадать, фиксируем показания", /Сколько/);
      await say("88,2", /Записал/);
    },
    1,
  );

  await scenario("посторонний вопрос не читается как вес", async () => {
    await say("Вес 80", /Записал/);
    await say("Какая погода сегодня?", /дневник веса/);
    await say("А вчера?", /Что показать/);
  });
  await scenario(
    "локальное подтверждение при отключённой модели",
    async () => {
      await say("На весах сегодня 80,4", /AI недоступен.*Записать.*80,4/);
      assert.deepEqual(await sql(), []);
      await say("да", /Записал/);
      assert.deepEqual(await sql(), [80400]);
    },
    1,
  );
}
