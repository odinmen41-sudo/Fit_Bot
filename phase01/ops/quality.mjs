import fs from "node:fs";
import { parseEnv } from "node:util";
import pg from "pg";
import { transport } from "../telegram.mjs";
import { populate } from "./coach-fixture.mjs";
import { migrate } from "../migrations.mjs";
const marker = ".fit-local/uat-db";
const c = parseEnv(fs.readFileSync(".env", "utf8"));
const tg = transport(c.STAGING_BOT_TOKEN);
const op = process.argv[2];
async function run() {
  const setup = op === "create";
  const name = setup
    ? "fit_uat_10" + Date.now()
    : fs.readFileSync(marker, "utf8").trim();
  if (
    !/^fit_uat_10[0-9]{13}$/.test(name) ||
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
      const isolated = new pg.Client({
        host: "127.0.0.1",
        port: 54839,
        database: name,
        user: "fitapp",
        password: c.POSTGRES_PASSWORD,
      });
      await isolated.connect();
      try {
        await migrate(isolated);
        console.log(
          await populate(
            isolated,
            Number(c.STAGING_BOT_ID),
            Number(c.OWNER_ID),
          ),
        );
        fs.writeFileSync(marker, name, { mode: 0o600, flag: "wx" });
      } finally {
        await isolated.end();
      }
      return;
    }
    const rows = (
      await db.query(
        "SELECT body,reply,sent,failed,blocked FROM fit3.quality JOIN fit3.inbox USING(uid) ORDER BY at_time,uid",
      )
    ).rows;
    console.log({
      received: rows.length,
      sent: rows.filter((r) => r.sent).length,
      blocked: rows.filter((r) => r.blocked).length,
      usage: (
        await db.query(
          "SELECT calls,responses,input_tokens+output_tokens tokens FROM fit3.ai_usage",
        )
      ).rows,
    });
    if (op === "review")
      for (const [i, r] of rows.entries())
        console.log(
          i + 1,
          JSON.stringify([r.body, r.reply]).replace(
            /(?:gsk_|sk-|[0-9]{7,}:)[a-zA-Z0-9_-]+/g,
            "[redacted]",
          ),
        );
    if (op === "close" && rows.length >= 15 && rows.every((r) => r.sent))
      fs.renameSync(marker, marker + "-completed-" + Date.now());
  } finally {
    await db.end();
  }
}
run().catch((e) => {
  if (e.counts) console.error(e.counts);
  console.error(
    "UAT unavailable",
    /^[A-Z0-9_]{3,20}$/.test(e.code) ? e.code : "guard",
    e.stack?.match(/(quality|coach-fixture|core|domain|telegram)\.mjs:\d+/g),
  );
  process.exitCode = 1;
});
