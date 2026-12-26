import { groqClassifier, groqModel } from "../groq.mjs";
import { budget } from "../intent.mjs";
import { connect, worker } from "../core.mjs";
import EmbeddedPostgres from "embedded-postgres";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";

async function run() {
  const root = mkdtempSync(join(tmpdir(), "fit-groq-"));
  const server = new EmbeddedPostgres({
    databaseDir: join(root, "db"), port: 54845, user: "postgres",
    password: randomBytes(24).toString("hex"), persistent: true, onLog: () => {},
  });
  await server.initialise();
  await server.start();
  let db, poll, reply, calls = 0;
  const usage = server.getPgClient();
  const updates = [];
  const tg = async (method, args) => {
    if (method === "getUpdates") return updates.splice(0);
    assert.equal(method, "sendMessage");
    reply = args.text;
  };
  try {
    await usage.connect();
    const live = groqClassifier(process.env, budget(usage, 1, groqModel, 1));
    const restart = async () => {
      await db?.end();
      db = server.getPgClient();
      await connect(db, 1);
      poll = worker(db, 1, 7, tg, async (...args) => {
        const action = await live(...args);
        calls++;
        return action;
      });
    };
    const send = async (id, text) => {
      reply = undefined;
      updates.push({ update_id: id, message: { message_id: id, date: 1798000000,
        chat: { type: "private", id: 7 }, from: { id: 7 }, text } });
      await poll();
      return reply;
    };
    const weights = async () => (await db.query("SELECT grams FROM fit3.measurements")).rows;
    await restart();
    assert.match(await send(1, "На весах сегодня 83,2"), /Записать.*83,2/);
    assert.equal(calls, 1);
    assert.deepEqual(await weights(), []);
    await restart();
    assert.match(await send(2, "да"), /Записал.*83,2/);
    await send(2, "да");
    await restart();
    assert.match(await send(3, "История веса"), /83,2 кг/);
    assert.deepEqual(await weights(), [{ grams: 83200 }]);
    const stats = (await usage.query("SELECT calls, responses, input_tokens, output_tokens FROM fit3.ai_usage")).rows[0];
    assert.equal(Number(stats.responses), 1);
    console.log("Groq + PG: confirmed, replayed, restarted, read", stats);
  } finally {
    await db?.end();
    await usage.end();
    await server.stop();
    rmSync(root, { recursive: true });
  }
}
run().catch(e => {
  console.error("Flow failed", e.stack?.match(/groq-flow.mjs:\d+/)?.[0]);
  process.exitCode = 1;
});
