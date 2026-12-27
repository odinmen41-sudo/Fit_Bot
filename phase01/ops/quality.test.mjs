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
import test from "node:test";
import { populate } from "./coach-fixture.mjs";
test("quality rehearsal with isolated history, protected writes and free followups", async () => {
  const live = process.argv.includes("--synthetic-free");
  const root = mkdtempSync(join(tmpdir(), "quality-"));
  const server = new EmbeddedPostgres({
    databaseDir: join(root, "db"),
    port: 54851,
    user: "postgres",
    password: randomBytes(20).toString("hex"),
    persistent: true,
    onLog: () => {},
  });
  await server.initialise();
  await server.start();
  let db,
    calls = 0,
    tokens = 0,
    id = 0,
    reply,
    queue = [];
  try {
    const name = "fit_uat_10" + Date.now();
    await server.createDatabase(name);
    db = server.getPgClient(name);
    await connect(db, 1);
    const now = Date.parse("2026-12-27T12:00Z");
    await populate(db, 1, 7, now);
    const ai = live
      ? groqClassifier(
          parseEnv(readFileSync(".env", "utf8")),
          async () => {
            if (++calls > 4) throw Error();
            return (u) => (tokens += u.input_tokens + u.output_tokens);
          },
          18000,
        )
      : Object.assign(async () => "unknown", {
          generate: async () => ({
            idea: "Сопоставь записи.",
            next: "Следи за техникой.",
          }),
        });
    let generated = 0;
    const poll = worker(
      db,
      1,
      7,
      async (method, p) => {
        if (method === "getUpdates") return queue.splice(0);
        reply = p.text;
      },
      ai,
      "UTC",
      undefined,
      "quality",
    );
    for (const [text, expected] of [
      ["Съел 100 г банана", /заблокированы/],
      ["Как там мой жим лёжа за месяц, двигаюсь вперед?", /60 → 67.5 кг/],
      ["А белок у меня как, что можно приготовить?", /120 г/],
      ["Тогда вкратце про сон, пожалуйста", /сон/],
      ["Вернемся к жиму, что посоветуешь с моим графиком?", /60 → 67.5/],
    ]) {
      if (live && id > 1) await delay(9000);
      id++;
      reply = null;
      queue.push({
        update_id: id,
        message: {
          date: now / 1000 + id,
          chat: { type: "private", id: 7 },
          from: { id: 7 },
          message_id: id,
          text,
        },
      });
      await poll();
      if (live)
        console.log(
          id,
          calls,
          tokens,
          reply?.split("\n\n").slice(-2).join(" ").slice(-720),
        );
      assert.match(reply, expected);
      if (reply?.includes("Предложение ·")) generated++;
      if (!live && id > 1) assert.match(reply, /Предложение/);
    }
    if (live) console.log({ generated, calls, tokens });
    assert.equal((await db.query("SELECT * FROM fit3.food_meal")).rowCount, 44);
    assert.equal(
      (await db.query("SELECT * FROM fit3.quality WHERE blocked")).rowCount,
      1,
    );
  } finally {
    await db?.end();
    await server.stop();
    rmSync(root, { recursive: true });
  }
});
