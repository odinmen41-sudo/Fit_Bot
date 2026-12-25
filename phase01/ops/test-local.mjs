import fs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

// Fresh standalone staging tree. Never access a user's .env, database or API.
const temp = fs.mkdtempSync(join(tmpdir(), "fitops-"));
function call(...args) {
  const stdout = execFileSync("./ops/fit", args, {
    cwd: temp,
    encoding: "utf8",
    timeout: 45000,
  });
  console.log(args.join(" "), stdout.trim());
  return stdout;
}
try {
  for (const name of fs
    .readdirSync(".")
    .filter(
      (n) =>
        n.endsWith(".mjs") ||
        n.endsWith(".sql") ||
        n === ".env.example" ||
        n === "ops",
    )) {
    fs.cpSync(name, join(temp, name), { recursive: true });
  }
  fs.symlinkSync(resolve("node_modules"), join(temp, "node_modules"));
  fs.writeFileSync(
    join(temp, "main.mjs"),
    `
    import pg from 'pg'
    const db=new pg.Client({connectionString:process.env.DATABASE_URL})
    await db.connect()
    await db.query('SELECT pg_advisory_lock(42)')
    await db.query("INSERT INTO fit3.inbox(bot,owner,uid,mid,body,at_time) VALUES(42,1,1,1,'test',now()) ON CONFLICT DO NOTHING")
    await db.query("INSERT INTO fit3.measurements(bot,owner,mid,grams,measured,original_mid) VALUES(42,1,1,80100,now(),1) ON CONFLICT DO NOTHING")
    setInterval(()=>{},30000)
  `,
  );
  call("setup");
  call("setup");
  assert.throws(() => call("start"));
  execFileSync(process.execPath, ["ops/local.mjs", "configure"], {
    cwd: temp,
    input:
      "42:" +
      randomBytes(24).toString("hex") +
      "\n1\nsk-" +
      randomBytes(24).toString("hex") +
      "\n",
  });
  assert.equal(fs.statSync(join(temp, ".env")).mode & 0o777, 0o600);
  call("doctor");
  call("start");
  assert.match(call("status"), /Polling lock: ON/);
  assert.throws(() => call("backup"));
  call("restart");
  // Simulate loss of PostgreSQL using only this disposable cluster.
  const { pg_ctl } = await import(
    "@embedded-postgres/" + process.platform + "-" + process.arch
  );
  execFileSync(pg_ctl, [
    "-D",
    join(temp, ".fit-local/pg"),
    "-m",
    "fast",
    "-w",
    "stop",
  ]);
  await delay(4000);
  assert.match(call("status"), /Polling lock: ON/);
  call("stop");
  assert.match(call("status"), /PostgreSQL: OFF/);
  const id = call("backup").match(/\d{13}/)[0];
  call("db-start");
  assert.match(call("restore", id), /измерений с учётом удалённых: 1/);
  fs.writeFileSync(
    join(temp, ".fit-local/backup-" + id, "tampered"),
    "bad data",
  );
  assert.throws(() => call("restore", id));
  call("db-stop");
  console.log("Local lifecycle OK");
} finally {
  call("stop");
  fs.rmSync(temp, { recursive: true });
}
