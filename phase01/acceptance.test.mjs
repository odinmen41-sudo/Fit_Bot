import test from "node:test";
import assert from "node:assert/strict";
import { cases, initGuide } from "./acceptance.mjs";
import { connect, worker } from "./core.mjs";
import EmbeddedPostgres from "embedded-postgres";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("isolated rehearsal, duplicate, mismatch rollback and restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "uat-"));
  const server = new EmbeddedPostgres({
    databaseDir: join(root, "db"),
    port: 54846,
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
    uid = 0,
    updates = [];
  const tg = async (method, args) => {
    if (method === "getUpdates") return updates.splice(0);
    reply = args.text;
  };
  const boot = async () => {
    db = server.getPgClient();
    await connect(db, 1);
    await initGuide(db);
    poll = worker(
      db,
      1,
      7,
      tg,
      async (t, c) => (c.topic === "coach" ? "log_weight" : "unknown"),
      "UTC",
      async () => "Покажи историю веса.",
      true,
    );
  };
  const send = async (text, voice = false, id = ++uid) => {
    updates.push({
      update_id: id,
      message: {
        date: 1798000000 + id,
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
    await send("Вес 96 кг");
    assert.match(reply, /Шаг не пройден/);
    for (const [i, [text]] of cases.entries()) {
      if (i === 25) {
        await send(
          "Если согласен передать тестовую речь в Groq (до 90 с, 4 МБ, текст останется в чате), напиши: Разрешаю голос Groq",
        );
        assert.match(reply, /за согласие/);
        assert.equal(
          (await db.query("SELECT * FROM fit3.speech WHERE enabled")).rowCount,
          0,
        );
      }
      await send(i === 4 ? text + "»" : text, i === 26);
      if (reply.includes("Шаг не пройден"))
        throw Error("Step " + (i + 1) + " " + reply);
      if (i === 6) {
        await db.end();
        await server.stop();
        await server.start();
        await boot();
      }
      await send(text, i === 26, uid);
      if (i === 26) {
        await send("/voiceoff");
        assert.match(reply, /Тест 26\/29/);
        assert.equal(
          (await db.query("SELECT enabled FROM fit3.speech")).rows[0].enabled,
          false,
        );
        await send(cases[25][0]);
        await send(text, true);
      }
    }
    assert.equal(
      (await db.query("SELECT * FROM fit3.acceptance WHERE passed")).rowCount,
      cases.length,
    );
  } finally {
    await db.end();
    await server.stop();
    rmSync(root, { recursive: true });
  }
});
