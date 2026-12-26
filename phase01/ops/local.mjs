import { groqKey } from "../groq.mjs";
import fs from "node:fs";
import { parseEnv } from "node:util";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { migrate } from "../migrations.mjs";
import { health } from "./health.mjs";

process.umask(0o077);
const root = ".fit-local",
  data = root + "/pg",
  running = root + "/supervisor",
  port = 54839;
const { initdb, pg_ctl } = await import(
  "@embedded-postgres/" + process.platform + "-" + process.arch
);
const exists = fs.existsSync,
  read = (file) => fs.readFileSync(file, "utf8");
const action = process.argv[2];
const random = () => randomBytes(32).toString("hex");
const cfg = () => parseEnv(read(".env"));
const url = (n = port, admin = false) =>
  "postgres://" +
  (admin
    ? "postgres:" + cfg().DB_ADMIN_PASSWORD
    : "fitapp:" + cfg().POSTGRES_PASSWORD) +
  "@127.0.0.1:" +
  n +
  (!admin && exists(root + "/uat-db") ? "/" + uatDB() : "/postgres");
function uatDB() {
  const name = read(root + "/uat-db").trim();
  if (!/^fit_uat_[0-9]+$/.test(name)) fail("Invalid UAT database");
  return name;
}
const fail = (message) => {
  throw new Error(message, { cause: "operator" });
};
const cleanEnv = { PATH: process.env.PATH, LANG: "C", LC_ALL: "C" };
function validate(c) {
  for (const [name, min, max] of [
    ["AI_DAILY_CALLS", 0, 5000],
    ["AI_OUTPUT_LIMIT", 64, 2000],
    ["AI_TIMEOUT_MS", 500, 60000],
  ]) {
    const value = Number(c[name]);
    if (!Number.isSafeInteger(value) || value < min || value > max)
      fail("Проверьте " + name);
  }
  try {
    new Intl.DateTimeFormat("ru", { timeZone: c.TZ_NAME });
  } catch {
    fail("Проверьте TZ_NAME");
  }
  if (c.AI_PROVIDER === "groq" && Number(c.AI_DAILY_CALLS)) groqKey(c);
  if (!/^[a-f0-9]{64}$/.test(c.POSTGRES_PASSWORD))
    fail("Проверьте POSTGRES_PASSWORD в .env (64 символа hex).");
  if (
    !/^[1-9]\d*:[\w-]{25,}$/.test(c.STAGING_BOT_TOKEN) ||
    c.STAGING_BOT_TOKEN.split(":")[0] !== c.STAGING_BOT_ID ||
    !/^[1-9]\d*$/.test(c.OWNER_ID) ||
    !Number.isSafeInteger(Number(c.OWNER_ID)) ||
    (((Number(c.AI_DAILY_CALLS) > 0 && c.AI_PROVIDER !== "groq") ||
      c.OPENAI_API_KEY) &&
      !/^sk-[\w-]{12,}$/.test(c.OPENAI_API_KEY)) ||
    !c.OPENAI_MODEL
  )
    fail("Настройте доступы через ./ops/fit configure.");
}
function writeConfig(text) {
  const temp = root + "/env-" + random();
  fs.writeFileSync(temp, text, { flag: "wx" });
  fs.renameSync(temp, ".env");
}
function command(bin, args, options = {}) {
  const result = spawnSync(bin, args, {
    env: cleanEnv,
    stdio: "ignore",
    timeout: 45000,
    ...options,
  });
  if (result.status !== 0)
    fail(
      "Ошибка PostgreSQL. Проверьте свободный порт, права и .fit-local/postgres.log.",
    );
}
function ctl(dir, ...args) {
  command(pg_ctl, ["-D", dir, "-w", "-t", "30", ...args]);
}
function online(dir = data) {
  return (
    exists(dir + "/PG_VERSION") &&
    spawnSync(pg_ctl, ["-D", dir, "status"], { stdio: "ignore", env: cleanEnv })
      .status === 0
  );
}
function boot(dir, n) {
  if (!online(dir)) {
    const log = root + "/postgres.log";
    if (exists(log) && fs.statSync(log).size > 2e6)
      fs.renameSync(log, log + ".1");
    ctl(
      dir,
      "-l",
      log,
      "-o",
      "-p " +
        n +
        " -h 127.0.0.1 -c unix_socket_directories= -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0",
      "start",
    );
  }
}
function down(dir = data) {
  if (online(dir)) ctl(dir, "-m", "fast", "stop");
}
async function database(dir = data, n = port) {
  if (!exists(dir + "/PG_VERSION")) fail("Сначала ./ops/fit setup");
  boot(dir, n);
  const db = new pg.Client({
    connectionString: url(n, true),
    connectionTimeoutMillis: 3000,
  });
  try {
    await db.connect();
    const {
      rows: [{ path }],
    } = await db.query("SELECT current_setting('data_directory') AS path");
    if (fs.realpathSync(path) !== fs.realpathSync(dir))
      fail("Конфликт порта PostgreSQL.");
    if (
      !(await db.query("SELECT 1 FROM pg_roles WHERE rolname='fitapp'"))
        .rowCount
    ) {
      await db.query(
        "CREATE ROLE fitapp LOGIN PASSWORD " +
          pg.escapeLiteral(cfg().POSTGRES_PASSWORD),
      );
    }
    await db.query("GRANT CONNECT, CREATE ON DATABASE postgres TO fitapp");
    await db.query("SET ROLE fitapp");
    await migrate(db);
    return (await db.query("SELECT count(*) AS n FROM fit3.measurements"))
      .rows[0].n;
  } finally {
    await db.end();
  }
}
function alive() {
  if (!exists(running)) return false;
  const pid = Number(read(running));
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
async function stop() {
  if (alive()) {
    fs.writeFileSync(root + "/stop", "");
    for (let i = 0; i < 200 && alive(); i++) await delay(100);
    if (alive()) fail("Процесс ещё завершается, повторите status.");
  }
  down();
  console.log("Локальные процессы остановлены.");
}
async function supervise() {
  fs.writeFileSync(running, String(process.pid), { flag: "wx" });
  let child,
    quitting = false;
  const quit = () => {
    quitting = true;
    child?.kill("SIGTERM");
  };
  const check = setInterval(() => {
    if (exists(root + "/stop")) quit();
  }, 250);
  process.on("SIGINT", quit);
  process.on("SIGTERM", quit);
  let attempts = 0;
  try {
    while (!quitting && attempts < 6) {
      const start = Date.now();
      try {
        await database();
        if (quitting) break;
        const env = { ...cleanEnv, ...cfg(), DATABASE_URL: url() };
        if (exists(root + "/uat-db")) env.FIT_UAT = "1";
        delete env.POSTGRES_PASSWORD;
        delete env.DB_ADMIN_PASSWORD;
        child = spawn(process.execPath, ["main.mjs"], {
          env,
          stdio: ["ignore", "inherit", "inherit"],
        });
        const monitor = setInterval(() => {
          if (!quitting && !online()) {
            try {
              boot(data, port);
            } catch {
              child.kill("SIGTERM");
            }
          }
        }, 3000);
        await new Promise((resolve) => {
          child.once("exit", resolve);
          child.once("error", resolve);
        });
        clearInterval(monitor);
        child = null;
      } catch {
        console.warn("PostgreSQL unavailable");
      }
      if (Date.now() - start > 120000) attempts = 0;
      attempts++;
      for (let j = 0; !quitting && j < Math.min(300, 10 * 2 ** attempts); j++)
        await delay(100);
    }
  } finally {
    clearInterval(check);
    fs.unlinkSync(running);
  }
}
async function start() {
  validate(cfg());
  if (alive()) fail("Процесс уже запущен. Используйте status.");
  await database();
  for (const name of [running, root + "/stop"])
    if (exists(name)) fs.unlinkSync(name);
  const log = root + "/bot.log";
  if (exists(log)) fs.renameSync(log, log + ".1");
  const fd = fs.openSync(log, "a");
  const svc = spawn(process.execPath, ["ops/local.mjs", "supervise"], {
    detached: true,
    env: cleanEnv,
    stdio: ["ignore", fd, fd],
  });
  svc.unref();
  fs.closeSync(fd);
  for (let i = 0; i < 80; i++) {
    await delay(200);
    if (alive() && (await health(url(), cfg().STAGING_BOT_ID)).polling) {
      console.log(
        "Бот держит блокировку PostgreSQL. Проверьте /start в Telegram.",
      );
      return;
    }
  }
  fail(
    "Polling не подтверждён. Проверьте status и .fit-local/bot.log, процесс может повторять запуск.",
  );
}
function fingerprint(path) {
  const hash = createHash("sha256");
  for (const file of fs.readdirSync(path, { recursive: true }).sort()) {
    const full = path + "/" + file,
      stat = fs.lstatSync(full);
    if (stat.isDirectory()) continue;
    if (!stat.isFile())
      fail("Обнаружена внешняя ссылка, копирование прервано.");
    hash
      .update(JSON.stringify([file, stat.size]))
      .update(fs.readFileSync(full));
  }
  return hash.digest("hex");
}
async function run() {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (fs.lstatSync(root).isSymbolicLink() || fs.statSync(root).mode & 0o077)
    fail("Проверьте права .fit-local (700).");
  if (
    exists(".env") &&
    (fs.lstatSync(".env").isSymbolicLink() || fs.statSync(".env").mode & 0o077)
  )
    fail("Проверьте права .env (chmod 600 .env).");
  switch (action) {
    case "setup":
      if (!exists(".env")) {
        if (exists(data)) fail("Восстановите прежний .env.");
        writeConfig(
          read(".env.example")
            .replace(/^POSTGRES_PASSWORD=$/m, "POSTGRES_PASSWORD=" + random())
            .replace(/^DB_ADMIN_PASSWORD=$/m, "DB_ADMIN_PASSWORD=" + random()),
        );
      }
      if (
        ![cfg().POSTGRES_PASSWORD, cfg().DB_ADMIN_PASSWORD].every((s) =>
          /^[a-f0-9]{64}$/.test(s),
        )
      )
        fail("Нужны POSTGRES_PASSWORD и DB_ADMIN_PASSWORD (64 символа hex).");
      if (!exists(data)) {
        const pw = root + "/init-" + random();
        fs.writeFileSync(pw, cfg().DB_ADMIN_PASSWORD + "\n", { flag: "wx" });
        try {
          command(initdb, [
            "-D",
            data,
            "-U",
            "postgres",
            "-A",
            "scram-sha-256",
            "-E",
            "UTF8",
            "--locale=C",
            "--pwfile=" + pw,
          ]);
        } finally {
          fs.unlinkSync(pw);
        }
      }
      await database();
      console.log(
        "PostgreSQL готов. Далее ./ops/fit configure и ./ops/fit start",
      );
      break;
    case "configure": {
      const [token, owner, key, calls, display = ""] = read(0).split("\n");
      if (
        !/^\d{1,4}$/.test(calls || "0") ||
        !/^[\p{L} -]{0,32}$/u.test(display)
      )
        fail("Проверьте имя и лимит.");
      const changes = {
        STAGING_BOT_TOKEN: token,
        STAGING_BOT_ID: token.split(":")[0],
        OWNER_ID: owner,
        OPENAI_API_KEY: key,
        AI_DAILY_CALLS: calls || "0",
        OWNER_NAME: display,
      };
      validate({ ...cfg(), ...changes });
      let text = read(".env");
      for (const [k, v] of Object.entries(changes))
        text = text.replace(new RegExp("^" + k + "=.*$", "gm"), k + "=" + v);
      validate(parseEnv(text));
      writeConfig(text);
      console.log("Сохранено в .env. Для запуска ./ops/fit start");
      break;
    }
    case "supervise":
      return supervise();
    case "restart":
      await stop();
      return start();
    case "start":
      return start();
    case "stop":
      return stop();
    case "db-start":
      await database();
      console.log("PostgreSQL запущен.");
      break;
    case "db-stop":
      if (alive()) fail("Используйте stop.");
      down();
      break;
    case "doctor":
    case "status": {
      const h = online() ? await health(url(), cfg().STAGING_BOT_ID) : {};
      console.log(
        "PostgreSQL:",
        h.ready ? "OK" : "OFF",
        "Supervisor:",
        alive() ? "ON" : "OFF",
        "Polling lock:",
        h.polling ? "ON" : "OFF",
      );
      if (action === "doctor") {
        if (!h.ready) fail("База не готова. Запустите setup.");
        validate(cfg());
        console.log(
          "Формат настроек проверен. Доступ к внешним API не проверялся.",
        );
      }
      break;
    }
    case "backup": {
      if (alive() || online() || exists(data + "/postmaster.pid"))
        fail("Сначала ./ops/fit stop.");
      const id = String(Date.now()),
        target = root + "/backup-" + id;
      const hash = fingerprint(data);
      fs.cpSync(data, target, {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
      if (hash !== fingerprint(target) || exists(data + "/postmaster.pid"))
        fail("Снимок не прошёл проверку.");
      fs.writeFileSync(target + ".sha256", hash, { flag: "wx" });
      console.log("Снимок", id);
      break;
    }
    case "restore": {
      const id = process.argv[3];
      if (!/^\d{13}$/.test(id)) fail("Укажите номер снимка.");
      const path = root + "/backup-" + id;
      if (read(path + ".sha256") !== fingerprint(path))
        fail("Нарушена целостность снимка.");
      const target = fs.mkdtempSync(root + "/restored-");
      fs.cpSync(path, target, { recursive: true });
      try {
        const n = await database(target, port + 1);
        console.log("Проверено", target, "измерений с учётом удалённых:", n);
      } finally {
        down(target);
      }
      break;
    }
    default:
      fail(
        "setup configure start stop restart status doctor db-start db-stop test backup restore <ID>",
      );
  }
}
run().catch((e) => {
  console.error(
    e.cause === "operator"
      ? e.message
      : "Операция не выполнена. Проверьте настройку и доступность PostgreSQL.",
    e.code || "",
  );
  process.exitCode = 1;
});
