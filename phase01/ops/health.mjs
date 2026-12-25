import pg from "pg";

// Read the bigint advisory key without contending with the poller at startup.
export async function health(url, id) {
  const db = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 3000,
    query_timeout: 3000,
  });
  try {
    await db.connect();
    const {
      rows: [result],
    } = await db.query(
      `SELECT to_regclass('fit3.inbox') IS NOT NULL AS ready, EXISTS (
       SELECT FROM pg_locks WHERE locktype='advisory' AND granted
       AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
       AND objsubid=1 AND mode='ExclusiveLock'
       AND classid::bigint=($1::bigint >> 32) AND objid::bigint=($1::bigint & 4294967295)
      ) AS polling`,
      [id || 0],
    );
    return result;
  } finally {
    await db.end();
  }
}
if (import.meta.main) {
  try {
    const { ready, polling } = await health(
      process.env.DATABASE_URL,
      process.env.STAGING_BOT_ID,
    );
    if (!ready || !polling) process.exitCode = 1;
  } catch {
    process.exitCode = 1;
  }
}
