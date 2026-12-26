import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export async function migrate(db) {
  await db.query("BEGIN");
  try {
    await db.query("SELECT pg_advisory_xact_lock(315,1)");
    await db.query(
      "CREATE SCHEMA IF NOT EXISTS fit3; CREATE TABLE IF NOT EXISTS fit3.migrations(version int PRIMARY KEY,digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const applied = (
      await db.query("SELECT * FROM fit3.migrations ORDER BY version")
    ).rows;
    const files = [
      "001.sql",
      "002.sql",
      "003.sql",
      "004.sql",
      "005.sql",
      "006.sql",
      "007.sql",
      "008.sql",
      "009.sql",
    ];
    if (applied.length > files.length) throw Error("Newer DB");
    for (const [index, name] of files.entries()) {
      const sql = readFileSync(new URL(name, import.meta.url), "utf8");
      const digest = createHash("sha256").update(sql).digest("hex");
      if (applied[index]) {
        if (
          applied[index].version !== index + 1 ||
          applied[index].digest !== digest
        )
          throw Error("Migration mismatch");
        continue;
      }
      await db.query(sql);
      await db.query(
        "INSERT INTO fit3.migrations(version,digest) VALUES($1,$2)",
        [index + 1, digest],
      );
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
}
