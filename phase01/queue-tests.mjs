import assert from "node:assert/strict";
import { worker } from "./core.mjs";
import { budget } from "./intent.mjs";
import { setTimeout as delay } from "node:timers/promises";

export async function queueTests(t, db) {
  const events = [],
    sent = [];
  let fail,
    uid = 0;
  function enqueue(text, props = {}) {
    const id = ++uid;
    events.push({
      update_id: id,
      message: {
        date: 1798000000,
        chat: { type: "private", id: 7 },
        from: { id: 7 },
        message_id: id,
        text,
        ...props,
      },
    });
    return id;
  }
  async function tg(method, args) {
    if (method === "getUpdates") return events.splice(0, 100);
    if (fail) await fail(args);
    sent.push(args);
  }
  const poll = worker(db, 3, 7, tg, async () => {
    throw Error("offline");
  });
  const sql = async (q, args) => (await db.query(q, args)).rows[0];
  const count = async () =>
    Number(
      (await sql("SELECT count(*) FROM fit3.measurements WHERE bot=3")).count,
    );
  await t.test("fresh chart empty", async () => {
    enqueue("График за 7 дней");
    await poll();
    assert.match(sent.at(-1).text, /пока нет/);
  });
  await t.test("batch private guard", async () => {
    const n = sent.length;
    enqueue("Вес 90", { chat: { id: 7, type: "group" } });
    enqueue("Вес 91", { from: { id: 7, is_bot: true } });
    enqueue("Вес 92", { from: { id: 8 } });
    enqueue("Вес 93", { chat: { id: 8, type: "private" } });
    await poll();
    assert.equal(sent.length, n);
    assert.equal(await count(), 0);
  });
  await t.test("photo without text", async () => {
    enqueue(undefined, { photo: [] });
    await poll();
    assert.match(sent.at(-1).text, /только текст/);
  });
  await t.test("message too long", async () => {
    enqueue("Вес 80" + " ".repeat(4100));
    await poll();
    assert.match(sent.at(-1).text, /длинное/);
    assert.equal(await count(), 0);
  });
  await t.test("fallback AI", async () => {
    enqueue("необычный вопрос");
    await poll();
    assert.match(sent.at(-1).text, /AI недоступен/);
  });
  await t.test("nonblocking permanent delivery error", async () => {
    const id = enqueue("Вес 81 кг");
    enqueue("Вес 82 кг");
    fail = (args) => {
      if (args.text.includes("81 кг"))
        throw Object.assign(Error("forbidden"), { permanent: true });
    };
    await assert.rejects(poll(), /forbidden/);
    fail = null;
    assert.match(sent.at(-1).text, /82 кг/);
    assert.ok(
      (await sql("SELECT failed FROM fit3.inbox WHERE bot=3 AND uid=$1", [id]))
        .failed,
    );
    assert.equal(await count(), 2);
  });
  await t.test("rate limit schedule and retry ceiling", async () => {
    const id = enqueue("Вес 83 кг");
    fail = () => {
      throw Object.assign(Error("rate"), { retryAfter: 10 });
    };
    for (let i = 1; i <= 5; i++) {
      await assert.rejects(poll(), /rate/);
      const row = await sql(
        "SELECT attempts,failed,retry_at>now() AS delayed FROM fit3.inbox WHERE bot=3 AND uid=$1",
        [id],
      );
      assert.deepEqual(row, { attempts: i, failed: i === 5, delayed: true });
      await db.query(
        "UPDATE fit3.inbox SET retry_at=now() WHERE bot=3 AND uid=$1",
        [id],
      );
    }
    fail = null;
    await poll();
    assert.equal(await count(), 3);
  });
  await t.test("concurrent polling serialized despite slow send", async () => {
    fail = () => delay(10);
    enqueue("Вес 84 кг");
    events.push(events.at(-1));
    await Promise.all([poll(), poll(), poll()]);
    fail = null;
    assert.equal(await count(), 4);
  });
  for (const days of [7, 30, 90])
    await t.test("PNG " + days, async () => {
      enqueue("График за " + days + " дней");
      await poll();
      assert.equal(sent.at(-1).photo.subarray(1, 4).toString(), "PNG");
      assert.match(sent.at(-1).caption, new RegExp(days));
    });
  await t.test("invalid period", async () => {
    enqueue("/chart 3");
    await poll();
    assert.match(sent.at(-1).text, /Выбери/);
  });
  await t.test("budget across model changes", async () => {
    const log = await budget(db, 3, "test", 1)();
    await log({ input_tokens: 30, output_tokens: 12 });
    await assert.rejects(budget(db, 3, "other", 1)(), /quota/);
    const row = await sql("SELECT * FROM fit3.ai_usage WHERE bot=3");
    assert.equal(+row.output_tokens, 12);
    assert.equal(+row.input_tokens, 30);
    assert.equal(row.calls, 1);
  });
  await t.test("unprocessed durable inbox after restart", async () => {
    await db.query(
      "INSERT INTO fit3.inbox(bot,owner,uid,mid,body,at_time) VALUES(3,7,50000,50000,'Вес 89 кг',now())",
    );
    await worker(db, 3, 7, tg, async () => {})();
    assert.equal(await count(), 5);
  });
  await t.test("1000 synthetic deliveries with replay", async () => {
    const start = Date.now(),
      rss = process.memoryUsage().rss,
      n = sent.length;
    for (let i = 0; i < 1000; i++) {
      enqueue("Вес " + (80 + (i % 10)) + " кг");
      if (i % 10 === 0) events.push(events.at(-1));
    }
    while (events.length) await poll();
    assert.equal(await count(), 1005);
    assert.equal(sent.length - n, 1000);
    assert.equal(
      +(
        await sql(
          "SELECT count(*) FROM fit3.inbox WHERE bot=3 AND NOT sent AND NOT failed",
        )
      ).count,
      0,
    );
    console.log(
      "load ms",
      Date.now() - start,
      "rss delta MiB",
      Math.round((process.memoryUsage().rss - rss) / 1048576),
    );
  });

  await t.test(
    "rollback between domain write and committed reply",
    async () => {
      const id = enqueue("Вес 78 кг");
      const broken = {
        query: (sql, args) => {
          if (sql.includes("SET reply="))
            throw Object.assign(Error("connection interrupted"), {
              code: "08006",
            });
          return db.query(sql, args);
        },
      };
      await assert.rejects(
        worker(broken, 3, 7, tg, async () => {})(),
        /connection interrupted/,
      );
      assert.equal(await count(), 1005);
      assert.equal(
        (await sql("SELECT reply FROM fit3.inbox WHERE bot=3 AND uid=$1", [id]))
          .reply,
        null,
      );
      await poll();
      assert.equal(await count(), 1006);
      assert.equal(
        (
          await sql(
            "SELECT count(*)::int AS n FROM fit3.versions WHERE bot=3 AND mid=$1",
            [id],
          )
        ).n,
        1,
      );
    },
  );
  await t.test("stale prompt never sent after cancellation", async () => {
    const id = enqueue("Удали последнюю запись");
    enqueue("/cancel");
    fail = (args) => {
      if (args.text.includes("Да или нет?")) throw Error("offline");
    };
    await assert.rejects(poll(), /offline/);
    fail = null;
    const n = sent.length;
    await poll();
    assert.equal(sent.length, n);
    assert.equal(
      (await sql("SELECT failed FROM fit3.inbox WHERE bot=3 AND uid=$1", [id]))
        .failed,
      true,
    );
  });
  await t.test("poll connection lost before receiving update", async () => {
    const id = enqueue("Вес 79 кг");
    await assert.rejects(
      worker(
        db,
        3,
        7,
        async () => {
          throw Error("offline");
        },
        async () => {},
      )(),
      /offline/,
    );
    assert.equal(await poll(), id + 1);
    assert.equal(await count(), 1007);
  });
  await t.test("disabled AI cannot reserve", async () => {
    await assert.rejects(budget(db, 4, "zero", 0)(), /quota/);
    assert.equal(
      await sql("SELECT * FROM fit3.ai_usage WHERE bot=4"),
      undefined,
    );
  });
}
