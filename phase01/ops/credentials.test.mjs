import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";

test("Secure credential input, simulated APIs only", (t) => {
  const cwd = fs.mkdtempSync(join(tmpdir(), "fit-rotation-"));
  t.after(() => fs.rmSync(cwd, { recursive: true }));
  fs.mkdirSync(join(cwd, ".fit-local"), { mode: 0o700 });
  const path = join(cwd, ".env");
  const secret = () => randomBytes(18).toString("hex");
  const old = "12345678:" + secret(),
    next = "12345678:" + secret(),
    key = "sk-" + secret();
  fs.writeFileSync(
    path,
    "AI_DAILY_CALLS=0\nSTAGING_BOT_ID=12345678\nSTAGING_BOT_TOKEN=" +
      old +
      "\nOPENAI_API_KEY=\n",
    { mode: 0o600 },
  );
  fs.writeFileSync(
    join(cwd, "fake.mjs"),
    `
 let hits=0
 globalThis.fetch=async (url,options)=>{
   hits++
   if(String(url)==='https://api.openai.com/v1/models/gpt-6.2-sol'&&options.method==='GET')return Response.json({id:'gpt-6.2-sol'})
   if(String(url).endsWith('/getMe')){
     if(hits===3&&process.env.TEST!=='active')return Response.json({ok:false,error_code:401},{status:401})
     return Response.json({ok:true,result:{is_bot:true,id:12345678,username:process.env.TEST==='wrong'?'other':'pavel_ai_fitness_staging_bot'}})
   }
   if(String(url).endsWith('/getWebhookInfo'))return Response.json({ok:true,result:{url:process.env.TEST==='hook'?'active':''}})
   process.exit(99)
 }`,
  );
  const run = (mode, input = "", TEST = "") => {
    const r = spawnSync(
      process.execPath,
      ["--import", "./fake.mjs", resolve("ops/credentials.mjs"), mode],
      { cwd, env: { TEST }, input, encoding: "utf8", timeout: 8000 },
    );
    for (const value of [old, next, key])
      assert.ok(!(r.stdout + r.stderr).includes(value));
    return r.status;
  };
  assert.equal(run("check"), 2);
  assert.equal(run("rotate", old), 1);
  for (const kind of ["wrong", "hook", "active"]) {
    assert.equal(run("rotate", next, kind), 1);
    assert.ok(fs.readFileSync(path, "utf8").includes(old));
  }
  assert.equal(run("rotate", next), 0);
  assert.equal(run("check"), 0);
  assert.equal(run("model"), 2);
  assert.equal(run("key", key), 0);
  assert.equal(run("model"), 0);
  assert.equal(fs.statSync(path).mode & 0o777, 0o600);
});
