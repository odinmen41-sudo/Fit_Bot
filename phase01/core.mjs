import { readFileSync } from "node:fs";
import { understand } from "./intent.mjs";

const kg = (g) => String(g / 1000).replace(".", ",") + " кг";
export async function connect(db, bot) {
  await db.connect();
  const lock = await db.query("SELECT pg_try_advisory_lock($1) ok", [bot]);
  if (!lock.rows[0].ok) throw Error("poller already active");
  await db.query(readFileSync(new URL("./001.sql", import.meta.url), "utf8"));
}

async function answer(db, row, ai, tz) {
  const { bot, owner, body, mid, at_time } = row;
  const key = [bot, owner];
  const date = new Intl.DateTimeFormat("ru-RU", { timeZone: tz });
  const day = (d) => date.format(d);
  const previous = (
    await db.query(
      "SELECT state FROM fit3.dialog WHERE bot=$1 AND owner=$2",
      key,
    )
  ).rows[0]?.state;
  const age = at_time - previous?.time;
  const state =
    age >= 0 && age < 900000 && day(previous.time) === day(at_time)
      ? previous
      : {};
  const intent = await understand(body, state, ai);
  const measured = new Date(
    intent.timestamp ?? +at_time - (intent.yesterday ? 86400000 : 0),
  );
  let next = { time: +at_time, topic: "weight" };
  let reply;
  switch (intent.action) {
    case "save": {
      const result = await db.query(
        `INSERT INTO fit3.measurements VALUES($1,$2,$3,$4,$5)
        RETURNING grams,measured`,
        [...key, mid, measured, intent.grams],
      );
      const saved = result.rows[0];
      reply =
        "Записал вес за " + day(saved.measured) + " — " + kg(saved.grams) + ".";
      break;
    }
    case "ask":
      next.ask = true;
      reply = "Сколько килограммов показали весы?";
      break;
    case "confirm":
      next.pending = { grams: intent.grams, timestamp: +measured };
      reply =
        "Записать вес тела " +
        kg(intent.grams) +
        " за " +
        day(measured) +
        "? Да или нет?";
      break;
    case "history":
    case "latest":
    case "week": {
      if (previous === state) next = state;
      const week = intent.action === "week";
      const records = (
        await db.query(
          `SELECT measured,grams FROM fit3.measurements
        WHERE bot=$1 AND owner=$2 AND measured<=$3
        AND (NOT $4::boolean OR (measured AT TIME ZONE $5)::date >= ($3::timestamptz AT TIME ZONE $5)::date-6)
        ORDER BY measured DESC,mid DESC LIMIT $6`,
          [
            ...key,
            at_time,
            week,
            tz,
            intent.action === "latest" ? 1 : week ? null : 20,
          ],
        )
      ).rows;
      reply =
        records.map((r) => day(r.measured) + " — " + kg(r.grams)).join("\n") ||
        "Измерений пока нет.";
      if (week) {
        const a = records.at(-1),
          b = records[0];
        reply =
          records.length < 2
            ? "За 7 дней нужно хотя бы два измерения."
            : "За 7 дней от первого до последнего замера (" +
              day(a.measured) +
              " → " +
              day(b.measured) +
              ") изменение " +
              kg(b.grams - a.grams) +
              ".";
      }
      break;
    }
    case "cancel":
      reply = "Отменил. Новых записей нет.";
      break;
    case "offline":
      reply = "AI недоступен. Попробуйте «Вес 82,5 кг» или «История веса».";
      break;
    default:
      reply =
        "Для записи напишите «Сегодня 82,5 кг». Для чтения — «Какой мой вес?» или «История веса».";
  }
  await db.query(
    `INSERT INTO fit3.dialog VALUES($1,$2,$3)
    ON CONFLICT(bot,owner) DO UPDATE SET state=excluded.state`,
    [...key, next],
  );
  return reply;
}

export function worker(db, bot, owner, tg, ai, tz = "Europe/Moscow") {
  async function drain() {
    const queue = await db.query(
      "SELECT * FROM fit3.inbox WHERE bot=$1 AND owner=$2 AND NOT sent ORDER BY at_time,uid",
      [bot, owner],
    );
    for (const row of queue.rows) {
      let reply = row.reply;
      if (!reply) {
        await db.query("BEGIN");
        try {
          reply = await answer(db, row, ai, tz);
          await db.query(
            "UPDATE fit3.inbox SET reply=$3 WHERE bot=$1 AND uid=$2",
            [bot, row.uid, reply],
          );
          await db.query("COMMIT");
        } catch (e) {
          await db.query("ROLLBACK");
          throw e;
        }
      }
      await tg("sendMessage", { chat_id: owner, text: reply });
      await db.query(
        "UPDATE fit3.inbox SET sent=true WHERE bot=$1 AND uid=$2",
        [bot, row.uid],
      );
    }
  }
  return async (offset) => {
    await drain();
    const updates = await tg("getUpdates", {
      offset,
      timeout: 25,
      allowed_updates: ["message"],
    });
    for (const u of updates) {
      const m = u.message;
      if (
        m?.chat.type === "private" &&
        m.chat.id === owner &&
        m.from?.id === owner &&
        m.text
      ) {
        await db.query(
          `INSERT INTO fit3.inbox(bot,uid,owner,mid,at_time,body)
          VALUES($1,$2,$3,$4,to_timestamp($5),$6) ON CONFLICT DO NOTHING`,
          [bot, u.update_id, owner, m.message_id, m.date, m.text],
        );
      }
      offset = u.update_id + 1;
    }
    await drain();
    return offset;
  };
}
