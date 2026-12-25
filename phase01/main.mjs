import pg from "pg";
import OpenAI from "openai";
import { setTimeout as delay } from "node:timers/promises";
import { connect, worker } from "./core.mjs";
import { classifier } from "./intent.mjs";

const env = process.env;
async function telegram(method, params = {}) {
  const response = await fetch(
    "https://api.telegram.org/bot" + env.STAGING_BOT_TOKEN + "/" + method,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(35000),
      redirect: "error",
    },
  );
  const data = await response.json();
  if (!response.ok || !data.ok) {
    await delay(1000 * (data.parameters?.retry_after || 1));
    throw Error("telegram");
  }
  return data.result;
}

async function main() {
  for (const name of [
    "STAGING_BOT_TOKEN",
    "STAGING_BOT_ID",
    "OWNER_ID",
    "DATABASE_URL",
    "OPENAI_API_KEY",
    "OPENAI_MODEL",
  ]) {
    if (!env[name]) throw Error("Missing " + name);
  }
  const owner = Number(env.OWNER_ID),
    bot = Number(env.STAGING_BOT_ID);
  if (![owner, bot].every((n) => Number.isSafeInteger(n) && n > 0))
    throw Error("Invalid ID");
  const tz = env.TZ_NAME || "Europe/Moscow";
  new Intl.DateTimeFormat("ru", { timeZone: tz });
  const client = new OpenAI({
    apiKey: env.OPENAI_API_KEY,
    baseURL: "https://api.openai.com/v1",
    timeout: Number(env.AI_TIMEOUT_MS || 10000),
    maxRetries: 0,
  });
  const me = await telegram("getMe");
  if (me.id !== bot || (await telegram("getWebhookInfo")).url)
    throw Error("Wrong bot or active webhook");
  const db = new pg.Client({ connectionString: env.DATABASE_URL });
  db.on("error", () => process.exit(1));
  await connect(db, bot);
  const poll = worker(
    db,
    bot,
    owner,
    telegram,
    classifier(client, env.OPENAI_MODEL, Number(env.AI_OUTPUT_LIMIT || 200)),
    tz,
  );
  console.log("Polling @" + me.username);
  let offset;
  while (true) {
    try {
      offset = await poll(offset);
    } catch (e) {
      if (e.code) throw e;
      console.warn("Polling or delivery failed, retrying");
      await delay(5000);
    }
  }
}
main().catch((e) => {
  console.error(
    /^(Missing |Invalid ID|Wrong bot)/.test(e.message)
      ? e.message
      : "Startup or connection failure",
    e.code || "",
  );
  process.exit(1);
});
