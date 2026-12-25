// Isolated compatibility probe, never patches or deploys the original Apps Script.
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
const root = new URL("../../", import.meta.url);
const context = vm.createContext({
  Utilities: {
    DigestAlgorithm: { SHA_256: "sha256" },
    Charset: { UTF_8: "utf8" },
    computeDigest: (algorithm, data, encoding) =>
      Array.from(
        new Int8Array(createHash(algorithm).update(data, encoding).digest()),
      ),
  },
});
for (const file of fs.readdirSync(root).filter((f) => f.endsWith(".js"))) {
  vm.runInContext(fs.readFileSync(new URL(file, root), "utf8"), context, {
    filename: file,
  });
}
for (const name of [
  "NutritionE2E01Oatmeal",
  "NutritionE2E02Clarification",
  "NutVoice01",
  "NutIntent01",
  "NutDialog01",
  "NutFollowup02",
  "NutRecipe01",
]) {
  const result = context["run" + name + "Tests"]();
  const failures = (result.results || result.tests).filter(
    (x) => x.status !== "PASS",
  );
  console.log(
    name,
    result.passed + "/" + result.total,
    ...failures.map((x) => x.id),
  );
  if (failures.length || result.passed !== result.total) process.exitCode = 1;
}
