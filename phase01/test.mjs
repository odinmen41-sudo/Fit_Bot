import { groqClassifier } from "./groq.mjs";
import { parseEnv } from "node:util";
import { extended } from "./extended-tests.mjs";
import { trainingTests } from "./training-tests.mjs";
import { nutritionTests } from "./nutrition-tests.mjs";
import { conversations } from "./dialogue-tests.mjs";
import { examples } from "./examples.mjs";
import { domainTests } from "./domain-tests.mjs";
import { readFileSync } from "node:fs";
import { queueTests } from "./queue-tests.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { randomBytes } from "node:crypto";
import { worker, connect } from "./core.mjs";
import { classifier } from "./intent.mjs";
import OpenAI from "openai";

test("phase01 PostgreSQL", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "fit3-"));
  const password = randomBytes(20).toString("hex");
  const server = new EmbeddedPostgres({
    databaseDir: join(root, "db"),
    user: "postgres",
    password,
    port: 54837,
    persistent: true,
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  let db,
    poll,
    updates = [],
    out = [],
    fail = false,
    now = 1798000000;
  t.after(async () => {
    await db?.end();
    await server.stop();
    rmSync(root, { recursive: true });
  });
  async function tg(method, args) {
    if (method === "getUpdates") return updates.splice(0);
    assert.equal(method, "sendMessage");
    assert.equal(args.chat_id, 7);
    if (fail) throw Error("send");
    out.push(args.text);
  }
  const ai = classifier(
    new OpenAI({
      apiKey: "fake",
      fetch: async (url, params) => {
        assert.equal(JSON.parse(params.body).text.format.strict, true);
        return Response.json({
          status: "completed",
          output: [
            {
              type: "message",
              content: [
                {
                  type: "output_text",
                  text: '{"action":"weight","ambiguous":false,"value":"116,3","unit":null,"date":"сегодня"}',
                },
              ],
            },
          ],
        });
      },
    }),
    "fake",
  );
  let called = false;
  async function coach(text, ctx) {
    if (ctx?.topic !== "coach") return ai(text, ctx);
    if (process.env.FIT_DELIVER !== "7" || called) throw Error("offline test");
    called = true;
    const real = groqClassifier(
      parseEnv(readFileSync(".env", "utf8")),
      async () => (u) =>
        console.log("Groq tokens", u.input_tokens, u.output_tokens),
    );
    return real(text, ctx);
  }
  async function restart() {
    await db?.end();
    db = server.getPgClient();
    await connect(db, 1);
    poll = worker(db, 1, 7, tg, coach, undefined, async (v) =>
      v.file_id === "dummy" ? "Съел 100 г банана" : v.file_id,
    );
  }
  await t.test("upgrade 001 with existing data", async () => {
    db = server.getPgClient();
    await db.connect();
    await db.query(readFileSync("001.sql", "utf8"));
    await db.query(
      "INSERT INTO fit3.inbox VALUES (8,1,7,1,now(),'test','ok',true); INSERT INTO fit3.measurements VALUES(8,7,1,now(),80000)",
    );
    await db.end();
    db = null;
    await restart();
    assert.equal(
      (await db.query("SELECT grams FROM fit3.versions WHERE bot=8")).rows[0]
        .grams,
      80000,
    );
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM fit3.migrations")).rows[0]
        .n,
      9,
    );
  });
  const count = async () =>
    Number(
      (await db.query("SELECT count(*) FROM fit3.measurements WHERE bot=1"))
        .rows[0].count,
    );
  async function send(id, text, mid = id, user = 7) {
    updates.push({
      update_id: id,
      message: {
        message_id: mid,
        date: now,
        chat: { type: "private", id: user },
        from: { id: user },
        ...(typeof text === "string" ? { text } : { voice: text }),
      },
    });
    assert.equal(await poll(), id + 1);
    return out.at(-1);
  }
  await t.test("start, empty, write, read", async () => {
    assert.match(await send(1, "/start"), /записи/);
    assert.match(await send(2, "Какой мой вес?"), /пока нет/);
    assert.match(await send(3, "Сегодня 118,2 кг"), /Записал.*118,2/);
    assert.match(await send(4, "какой мой вес?"), /118,2 кг/);
  });
  await t.test("replay, message id, unauthorized, plan", async () => {
    const n = out.length;
    await send(3, "Сегодня 118,2 кг");
    await send(5, "Вес 90", 3);
    await send(6, "Вес 90", 6, 8);
    assert.equal(out.length, n);
    await send(7, "Хочу вес 75 кг");
    assert.equal(await count(), 1);
  });
  await t.test("pending across restart and read", async () => {
    await send(8, "Запиши вес");
    await restart();
    await send(9, "История веса");
    assert.match(await send(10, "117.5"), /Записал.*117,5/);
    assert.match(await send(11, "Как изменился за неделю?"), /-0,7 кг/);
  });
  await t.test("structured AI confirmation", async () => {
    assert.match(await send(12, "На весах сегодня 116,3"), /Записать.*116,3/);
    assert.equal(await count(), 2);
    assert.match(await send(13, "да"), /Записал.*116,3/);
  });
  await t.test(
    "outbox after failure, restart, duplicate, history",
    async () => {
      fail = true;
      await assert.rejects(send(14, "Вес 116,3 кг"), /send/);
      assert.equal(await count(), 4);
      fail = false;
      await restart();
      assert.match(await send(14, "Вес 116,3 кг"), /Записал/);
      assert.equal(await count(), 4);
      assert.match(
        await send(15, "История веса"),
        /116,3.*\n.*116,3.*\n.*117,5.*\n.*118,2/,
      );
    },
  );
  await t.test("expired confirmation and prior day", async () => {
    await send(16, "На весах 100");
    now += 86400;
    await send(17, "да");
    assert.equal(await count(), 4);
    await send(18, "Вчера 95 кг");
    assert.match(await send(19, "/weight"), /95 кг/);
  });

  await queueTests(t, db);
  await domainTests(t, db);
  await examples(t, db);
  await conversations(t, db, async () => {
    await db.end();
    db = null;
    await server.stop();
    await server.start();
    await restart();
    return db;
  });
  await nutritionTests(t, send, async () => {
    await db.end();
    db = null;
    await server.stop();
    await server.start();
    await restart();
  });
  await trainingTests(
    t,
    send,
    async () => {
      await db.end();
      db = null;
      await server.stop();
      await server.start();
      await restart();
    },
    () => {
      now += 86400;
    },
  );
  await extended(t, send, async () => {
    await db.end();
    db = null;
    await server.stop();
    await server.start();
    await restart();
  });
  await t.test("fresh Node processes and disk restart", async () => {
    await db.end();
    db = null;
    function child(id) {
      execFileSync(
        process.execPath,
        ["--import", "./smoke-fixture.mjs", "main.mjs"],
        {
          timeout: 10000,
          env: {
            SMOKE_ID: String(id),
            STAGING_BOT_ID: "2",
            OWNER_ID: "7",
            STAGING_BOT_TOKEN: "fake",
            OPENAI_API_KEY: "fake",
            OPENAI_MODEL: "fake",
            DATABASE_URL:
              "postgres://postgres:" + password + "@127.0.0.1:54837/postgres",
          },
        },
      );
    }
    child(1);
    await server.stop();
    await server.start();
    child(2);
  });
});
