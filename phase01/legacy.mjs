import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const context = vm.createContext({});
for (const file of fs.readdirSync("..").filter((f) => f.endsWith(".js"))) {
  vm.runInContext(fs.readFileSync("../" + file, "utf8"), context, {
    filename: file,
  });
}
for (const run of [
  context.runWeightE2E01AuthoritativeTests,
  context.runDialogCoordinatorReliabilityTests,
]) {
  const result = run();
  console.log(run.name, result.passed, result.total, result.status);
  assert.equal(result.status, "PASS");
}
