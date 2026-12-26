import OpenAI from "openai";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const model = "gpt-6.2-sol";
const dir = ".fit-local";
const file = dir + "/.env.openai";

function requirePrivate(path, folder = false) {
  const stat = fs.lstatSync(path);
  if (
    !(folder ? stat.isDirectory() : stat.isFile()) ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o077) !== 0
  )
    throw Error();
}
function readKey(path) {
  if (!fs.existsSync(path)) return "";
  requirePrivate(path);
  return parseEnv(fs.readFileSync(path, "utf8")).OPENAI_API_KEY || "";
}
export function localKey() {
  if (fs.existsSync(dir)) requirePrivate(dir, true);
  return readKey(file) || readKey(".env") || process.env.OPENAI_API_KEY || "";
}
export function clientFor(apiKey) {
  if (!/^sk-[A-Za-z0-9_-]{12,}$/.test(apiKey)) throw Error();
  return new OpenAI({
    apiKey,
    baseURL: "https://api.openai.com/v1",
    maxRetries: 0,
    timeout: 15000,
    logLevel: "off",
    fetchOptions: { redirect: "error" },
  });
}
export async function verify(apiKey) {
  const client = clientFor(apiKey);
  const card = await client.models.retrieve(model);
  if (card.id !== model) throw Error();
  return client;
}
async function main() {
  const mode = process.argv[2];
  if (!["save", "check"].includes(mode)) throw Error();
  const key = mode === "save" ? fs.readFileSync(0, "utf8").trim() : localKey();
  if (!key) {
    console.log("Ключ OpenAI не найден.");
    process.exitCode = 2;
    return;
  }
  await verify(key);
  if (mode === "save") {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    requirePrivate(dir, true);
    const tmp = file + "." + randomBytes(12).toString("hex");
    fs.writeFileSync(tmp, "OPENAI_API_KEY=" + key + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    fs.renameSync(tmp, file);
    console.log(
      "Ключ сохранён отдельно от настроек бота. Доступ только владельцу файла.",
    );
  }
  console.log("GPT-6.2 Sol доступна в каталоге проекта. Генераций не было.");
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((e) => {
    const messages = {
      401: "Ключ отклонён.",
      403: "Нет прав на чтение модели.",
      404: "Модель недоступна для проекта.",
      429: "Лимит запросов. Повторите позже.",
    };
    console.error(
      messages[e.status] ||
        "Проверка не завершена. Проверьте сеть, формат ключа и права файлов.",
    );
    process.exitCode = e.status === 401 ? 3 : 1;
  });
