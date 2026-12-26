import { readFileSync, writeFileSync, renameSync, lstatSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import OpenAI from "openai";
import { transport } from "../telegram.mjs";

const expected = "pavel_ai_fitness_staging_bot";
const fingerprint = (t) => createHash("sha256").update(t).digest("hex");
const fail = (message, code = 1) => {
  console.log(message);
  process.exitCode = code;
};
const marker = ".fit-local/staging-rotation.json";
function save(raw, key, value) {
  const pattern = new RegExp("^" + key + "=.*$", "gm");
  if (raw.match(pattern)?.length !== 1) throw Error();
  const temp = ".env." + randomBytes(12).toString("hex");
  writeFileSync(temp, raw.replace(pattern, key + "=" + value), {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(temp, ".env");
}
async function main() {
  const stat = lstatSync(".env");
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw Error();
  const raw = readFileSync(".env", "utf8"),
    env = parseEnv(raw);
  if (env.AI_DAILY_CALLS !== "0")
    return fail("Для бесплатной проверки нужен AI_DAILY_CALLS=0.");
  const mode = process.argv[2];
  const input = () => readFileSync(0, "utf8").trim();
  if (mode === "model" || mode === "key") {
    const key = mode === "key" ? input() : env.OPENAI_API_KEY;
    if (!key || !/^sk-[\w-]{12,}$/.test(key))
      return fail("Ключ OpenAI не настроен.", 2);
    const client = new OpenAI({
      apiKey: key,
      baseURL: "https://api.openai.com/v1",
      timeout: 10000,
      maxRetries: 0,
    });
    const m = await client.models.retrieve("gpt-6.2-sol");
    if (m.id !== "gpt-6.2-sol") throw Error();
    if (mode === "key") save(raw, "OPENAI_API_KEY", key);
    console.log("GPT-6.2 Sol доступна в каталоге. Генераций нет.");
    return;
  }
  const old = env.STAGING_BOT_TOKEN;
  if (!["check", "rotate"].includes(mode)) throw Error();
  let proof;
  try {
    proof = JSON.parse(readFileSync(marker, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT" || !old) throw e;
    proof = { old: fingerprint(old), verified: false };
    writeFileSync(marker, JSON.stringify(proof), { flag: "wx", mode: 0o600 });
  }
  if (mode === "check" && !proof.verified)
    return fail("Замена токена не подтверждена.", 2);
  const token = mode === "rotate" ? input() : old;
  if (
    !/^\d{7,12}:[\w-]{30,50}$/.test(token) ||
    token.split(":")[0] !== env.STAGING_BOT_ID ||
    fingerprint(token) === proof.old
  )
    return fail("Нужен новый токен именно этого STAGING.");
  const api = transport(token),
    me = await api("getMe");
  if (
    !me.is_bot ||
    me.username !== expected ||
    String(me.id) !== env.STAGING_BOT_ID ||
    (await api("getWebhookInfo")).url
  )
    throw Error();
  if (mode === "rotate") {
    if (fingerprint(old) !== proof.old) throw Error();
    try {
      await transport(old)("getMe");
      return fail("Прежний токен ещё действует.");
    } catch (e) {
      if (![401, 404].includes(e.status)) throw e;
    }
    save(raw, "STAGING_BOT_TOKEN", token);
    writeFileSync(marker, JSON.stringify({ ...proof, verified: true }), {
      mode: 0o600,
    });
  }
  console.log("Проверены замена токена, STAGING и отсутствие webhook.");
}
main().catch((e) =>
  fail(
    "Проверка не завершена. Статус " +
      (Number(e.status) || "локальная ошибка или сеть"),
  ),
);
