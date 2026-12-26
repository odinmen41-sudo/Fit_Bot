import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { runCases } from "./sol-smoke.mjs";

test("OpenAI-only: isolated private key, metadata only, no bot config changes", (t) => {
  const cwd = fs.mkdtempSync(join(tmpdir(), "sol-config-"));
  t.after(() => fs.rmSync(cwd, { recursive: true }));
  const config = join(cwd, ".env");
  const secret = "sk-" + randomBytes(20).toString("hex");
  const raw = "OPENAI_API_KEY=\nAI_DAILY_CALLS=0\nOWNER_ID=123\n";
  fs.writeFileSync(config, raw, { mode: 0o600 });
  fs.writeFileSync(
    join(cwd, "mock.mjs"),
    `
 let n=0
 globalThis.fetch=async (url,opt)=>{
 if(String(url)!=='https://api.openai.com/v1/models/gpt-6.2-sol'||opt.method!=='GET'||++n!==1)process.exit(88)
 if(process.env.DENY)return Response.json({error:{message:opt.headers.get('authorization')}},{status:401})
 return Response.json({id:'gpt-6.2-sol',object:'model'})
 }
 `,
  );
  const run = (mode, input = "", deny = "") => {
    const r = spawnSync(
      process.execPath,
      ["--import", "./mock.mjs", resolve("ops/openai-access.mjs"), mode],
      { cwd, input, encoding: "utf8", env: { DENY: deny }, timeout: 5000 },
    );
    assert.ok(!(r.stdout + r.stderr).includes(secret));
    return r.status;
  };
  const file = join(cwd, ".fit-local/.env.openai");
  assert.equal(run("check"), 2);
  assert.equal(run("save", secret, "1"), 3);
  assert.ok(!fs.existsSync(file));
  assert.equal(run("save", secret), 0);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(run("check"), 0);
  assert.equal(fs.readFileSync(config, "utf8"), raw);
  fs.chmodSync(file, 0o644);
  assert.equal(run("check"), 1);
});
test("Synthetic test plan never sends a request by default or on piped approval", () => {
  for (const args of [[], ["--live"]]) {
    const r = spawnSync(process.execPath, ["ops/sol-smoke.mjs", ...args], {
      env: {},
      input: "SOL 0.25\n",
      encoding: "utf8",
    });
    assert.equal(r.status, args.length ? 1 : 0);
  }
});
test("Mock responses: 15 calls, capped output, no additional attempts", async () => {
  const rows = [];
  const s = await runCases(
    {
      responses: {
        create: async (body) => {
          assert.equal(body.max_output_tokens, 256);
          assert.equal(body.store, false);
          return {
            status: "completed",
            usage: { input_tokens: 600, output_tokens: 80 },
            output: [
              {
                type: "message",
                content: [
                  {
                    type: "output_text",
                    text: JSON.stringify({
                      action: "unknown",
                      ambiguous: true,
                      value: null,
                      unit: null,
                      date: null,
                    }),
                  },
                ],
              },
            ],
          };
        },
      },
    },
    (row) => rows.push(row),
  );
  assert.equal(s.calls, 15);
  assert.equal(rows.length, 15);
  assert.equal(s.input, 9000);
  assert.equal(s.output, 1200);
  assert.equal(s.passed, 4);
  assert.equal(s.upperMicros, 57000);
});
for (const kind of ["timeout", "no usage", "overspend", "malformed"]) {
  test("Stop after " + kind, async () => {
    const s = await runCases(
      {
        responses: {
          create: async () => {
            if (kind === "timeout") throw Error();
            if (kind === "no usage") return {};
            return {
              usage: {
                input_tokens: kind === "overspend" ? 5000 : 300,
                output_tokens: 80,
              },
              status: "incomplete",
            };
          },
        },
      },
      () => {},
    );
    assert.equal(s.calls, 1);
    assert.equal(s.unmetered, ["timeout", "no usage"].includes(kind));
    assert.equal(s.passed, 0);
  });
}
