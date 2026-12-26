import fs from "node:fs";
import { parseEnv } from "node:util";
import pg from "pg";
import { transport } from "../telegram.mjs";
import { prompt, cases } from "../acceptance.mjs";
const marker = ".fit-local/uat-db";
const c = parseEnv(fs.readFileSync(".env", "utf8"));
const tg = transport(c.STAGING_BOT_TOKEN);
const op = process.argv[2];
async function run() {
  const setup = op === "create";
  const name = setup
    ? "fit_uat_" + Date.now()
    : fs.readFileSync(marker, "utf8").trim();
  if (
    !/^fit_uat_[0-9]+$/.test(name) ||
    c.AI_PROVIDER !== "groq" ||
    c.GROQ_FREE_CONFIRMED !== "1"
  )
    throw Error();
  if (setup || op === "invite") {
    const me = await tg("getMe");
    if (
      me.username !== "pavel_ai_fitness_staging_bot" ||
      String(me.id) !== c.STAGING_BOT_ID
    )
      throw Error();
  }
  const db = new pg.Client({
    host: "127.0.0.1",
    port: 54839,
    database: setup ? "postgres" : name,
    user: setup ? "postgres" : "fitapp",
    password: setup ? c.DB_ADMIN_PASSWORD : c.POSTGRES_PASSWORD,
  });
  await db.connect();
  try {
    if (setup) {
      if (fs.existsSync(marker)) throw Error();
      if (
        fs.realpathSync(
          (await db.query("SHOW data_directory")).rows[0].data_directory,
        ) !== fs.realpathSync(".fit-local/pg")
      )
        throw Error();
      await db.query("CREATE DATABASE " + name + " OWNER fitapp");
      fs.writeFileSync(marker, name, { mode: 0o600, flag: "wx" });
      console.log("Created isolated DB");
      return;
    }
    const rows = (
      await db.query(
        "SELECT step,passed,a.voice,sent,failed FROM fit3.acceptance a JOIN fit3.inbox i USING(uid) ORDER BY uid",
      )
    ).rows;
    const ok = rows.filter((x) => x.passed && x.sent);
    console.log({
      delivered: ok.length,
      attempts: rows.length,
      voice: ok.filter((x) => x.voice).length,
      issues: rows.filter((x) => !x.passed || !x.sent).map((x) => x.step),
      complete:
        ok.length === cases.length && ok.every((x, i) => x.step === i + 1),
    });
    const usage = (
      await db.query(
        "SELECT model,sum(calls)::int calls,sum(responses)::int responses,sum(input_tokens+output_tokens)::int tokens FROM fit3.ai_usage GROUP BY model",
      )
    ).rows;
    console.log({
      usage,
      undelivered: (
        await db.query("SELECT count(*)::int n FROM fit3.inbox WHERE NOT sent")
      ).rows[0].n,
    });
    if (op === "invite") {
      if (rows.length) throw Error();
      await tg("sendMessage", {
        chat_id: c.OWNER_ID,
        text:
          "Изолированная проверка STAGING · только вымышленные данные. Отправляй по одному сообщению без кавычек, я покажу следующий шаг. Можно говорить своими словами, сохраняя числа. На шаге 26 отдельно спрошу согласие на обработку голоса.\n\n" +
          prompt(1),
      });
      console.log("invitation delivered");
    }
  } finally {
    await db.end();
  }
}
run().catch(() => {
  console.error("UAT unavailable");
  process.exitCode = 1;
});
