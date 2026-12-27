import { initGuide } from "./acceptance.mjs";
import { speechClient, whisper } from "./speech.mjs";
import { groqClassifier, groqModel } from "./groq.mjs";
import { existsSync, unlinkSync } from "node:fs";
import pg from "pg";
import OpenAI from "openai";
import { setTimeout as delay } from "node:timers/promises";
import { connect, worker } from "./core.mjs";
import { classifier, budget } from "./intent.mjs";
import { transport } from "./telegram.mjs";

const env = process.env;
function number(name, defaultValue, min, max) {
  const n = Number(env[name] ?? defaultValue);
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw Error("Invalid " + name);
  return n;
}
async function main() {
  for (const name of [
    "STAGING_BOT_TOKEN",
    "STAGING_BOT_ID",
    "OWNER_ID",
    "DATABASE_URL",

    "OPENAI_MODEL",
  ]) {
    if (!env[name]) throw Error("Missing " + name);
  }
  const owner = number("OWNER_ID", 0, 1, Number.MAX_SAFE_INTEGER);
  const bot = number("STAGING_BOT_ID", 0, 1, Number.MAX_SAFE_INTEGER);
  const guide = env.FIT_UAT === "1";
  const tz = guide ? "UTC" : env.TZ_NAME || "Europe/Moscow";
  new Intl.DateTimeFormat("ru", { timeZone: tz });
  const calls = number("AI_DAILY_CALLS", 0, 0, 5000);
  const provider = env.AI_PROVIDER ?? "openai";
  if (!["openai", "groq"].includes(provider))
    throw Error("Invalid AI_PROVIDER");
  const groq = provider === "groq";
  if (calls && !groq && !env.OPENAI_API_KEY)
    throw Error("Missing OPENAI_API_KEY");
  const client =
    calls &&
    !groq &&
    new OpenAI({
      apiKey: env.OPENAI_API_KEY,
      baseURL: "https://api.openai.com/v1",
      timeout: number("AI_TIMEOUT_MS", 10000, 500, 60000),
      maxRetries: 0,
    });
  const tg = transport(env.STAGING_BOT_TOKEN);
  const config = {
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
    statement_timeout: 20000,
    keepAlive: true,
  };
  const pool = new pg.Pool({ ...config, max: 1 });
  pool.on("error", () => console.warn("Usage database disconnected"));
  const ai = !calls
    ? async () => {
        throw Error("AI disabled");
      }
    : groq
      ? groqClassifier(
          env,
          budget(pool, bot, groqModel, Math.min(100, calls)),
          number("AI_TIMEOUT_MS", 10000, 500, 60000),
        )
      : classifier(
          client,
          env.OPENAI_MODEL,
          number("AI_OUTPUT_LIMIT", 200, 64, 2000),
          budget(pool, bot, env.OPENAI_MODEL, calls),
        );
  let offset,
    wait = 1000;
  while (true) {
    const db = new pg.Client(config);
    let disconnected = false;
    db.on("error", () => {
      disconnected = true;
    });
    try {
      const me = await tg("getMe");
      if (me.id !== bot || (await tg("getWebhookInfo")).url)
        throw Error("Wrong bot or active webhook");
      if (
        guide &&
        (me.username !== "pavel_ai_fitness_staging_bot" ||
          !groq ||
          !/^\/fit_uat_[0-9]+$/.test(new URL(env.DATABASE_URL).pathname))
      )
        throw Error("Wrong bot or UAT database");
      await connect(db, bot);
      const quality =
        guide &&
        /^\/fit_uat_10[0-9]{13}$/.test(new URL(env.DATABASE_URL).pathname);
      if (quality) await db.query("SELECT uid FROM fit3.quality LIMIT 0");
      else if (guide) await initGuide(db);
      const poll = worker(
        db,
        bot,
        owner,
        tg,
        ai,
        tz,
        groq && calls
          ? speechClient(
              env,
              tg,
              budget(pool, bot, whisper, Math.min(30, calls)),
            )
          : undefined,
        quality ? "quality" : guide,
      );
      console.log("Polling active");
      const probe = ".fit-local/check-groq-once";
      if (
        groq &&
        calls &&
        me.username === "pavel_ai_fitness_staging_bot" &&
        existsSync(probe)
      ) {
        unlinkSync(probe);
        try {
          const intent = await ai("Покажи все замеры веса");
          if (intent !== "history") throw Error("Unexpected intent");
          await tg("sendMessage", {
            chat_id: owner,
            text: "STAGING · Проверка Groq. Запрос «Покажи все замеры веса» распознан как история веса. Данные не изменены.",
          });
          console.log("Groq probe delivered");
        } catch {
          console.warn("Groq probe failed");
        }
      }
      while (!disconnected) {
        try {
          offset = await poll(offset);
          wait = 1000;
        } catch (e) {
          if (!e.telegram || [401, 409].includes(e.status)) throw e;
          console.warn("Telegram retry", e.status || 0);
          await delay(Math.max(wait, 1000 * e.retryAfter || 0));
          wait = Math.min(30000, wait * 2);
        }
      }
    } catch (e) {
      if (
        /^(Wrong bot|poller already|Migration mismatch|Newer DB)/.test(
          e.message,
        ) ||
        [401, 409].includes(e.status)
      )
        throw e;
      console.warn(
        "Connection or processing failed; reconnecting",
        e.status || 0,
      );
      wait = Math.max(wait, 1000 * e.retryAfter || 0);
    } finally {
      await db.end().catch(() => {});
    }
    await delay(wait);
    wait = Math.min(30000, wait * 2);
  }
}
main().catch((e) => {
  console.error(
    /^(Missing |Invalid |Wrong bot|poller already|Migration mismatch|Newer DB)/.test(
      e.message,
    )
      ? e.message
      : "Startup failed",
    e.status || "",
  );
  process.exit(1);
});
