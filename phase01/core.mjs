import { checkStep } from "./acceptance.mjs";
import { speech } from "./speech.mjs";
import { migrate } from "./migrations.mjs";
import { answer } from "./domain.mjs";
import { graph } from "./chart.mjs";

export async function connect(db, bot) {
  await db.connect();
  const lock = await db.query("SELECT pg_try_advisory_lock($1) ok", [bot]);
  if (!lock.rows[0].ok) throw Error("poller already active");
  await migrate(db);
}

async function prepare(db, row, ai, tz, transcribe, guide) {
  const original = row;
  await db.query("BEGIN");
  try {
    if (guide) await db.query("SAVEPOINT before_case");
    // A Telegram text selection can include one or both outer quotes.
    const normalized =
      row.body.length > 1000
        ? row.body
        : row.body
            .trim()
            .replace(/^[«“"]+|[»”"]+$/gu, "")
            .trim();

    row = { ...row, body: normalized };
    let payload;
    const spoken = await speech(
      db,
      row,
      transcribe,
      (text) => answer(db, { ...row, body: text }, ai, tz),
      tz,
    );
    if (spoken) payload = { reply: spoken };
    else if (!row.body)
      payload = {
        reply: "Пока я принимаю только текст. Напиши, например, «Вес 82 кг».",
      };
    else if (row.body.length > 1000)
      payload = {
        reply:
          "Сообщение слишком длинное. Отправь один короткий запрос про вес.",
      };
    else if (
      /^(?:покажи |построй |пришли )?(?:график|\/chart)/i.test(row.body.trim())
    )
      payload = await graph(db, row, tz);
    else payload = { reply: await answer(db, row, ai, tz) };
    if (
      row.body.trim() === "/start" &&
      /^[\p{L} -]{1,32}$/u.test(process.env.OWNER_NAME || "")
    ) {
      payload.reply = process.env.OWNER_NAME + ", привет! " + payload.reply;
    }
    if (guide === "quality")
      await db.query("INSERT INTO fit3.quality VALUES($1,false)", [row.uid]);
    else if (guide) await checkStep(db, row, payload);
    if (payload.reply.length > 4000)
      payload.reply = payload.reply.slice(0, 3900) + "\n… Уточни период.";
    await db.query(
      "UPDATE fit3.inbox SET reply=$3,photo=$4,voice=NULL WHERE bot=$1 AND uid=$2",
      [row.bot, row.uid, payload.reply, payload.photo],
    );
    await db.query("COMMIT");
    Object.assign(original, payload);
  } catch (e) {
    await db.query("ROLLBACK");
    if (guide === "quality" && e.code === "P1010") {
      original.reply =
        "В тестовом профиле изменения заблокированы. Записи остались прежними.";
      await db.query(
        "WITH q AS (INSERT INTO fit3.quality VALUES($2,true)) UPDATE fit3.inbox SET reply=$3 WHERE bot=$1 AND uid=$2",
        [row.bot, row.uid, original.reply],
      );
      return;
    }
    throw e;
  }
}

export function worker(
  db,
  bot,
  owner,
  tg,
  ai,
  tz = "Europe/Moscow",
  transcribe,
  guide = false,
) {
  async function drain() {
    let error;
    const queue = await db.query(
      `SELECT * FROM fit3.inbox WHERE bot=$1 AND owner=$2
      AND NOT sent AND NOT failed AND retry_at<=now() ORDER BY at_time,uid LIMIT 100`,
      [bot, owner],
    );
    for (const row of queue.rows) {
      try {
        if (!row.reply) await prepare(db, row, ai, tz, transcribe, guide);
        else if (row.reply.endsWith("Да или нет?")) {
          const active = await db.query(
            "SELECT 1 FROM fit3.dialog WHERE bot=$1 AND owner=$2 AND state->>'promptMid'=$3",
            [bot, owner, String(row.mid)],
          );
          if (!active.rowCount) {
            await db.query(
              "UPDATE fit3.inbox SET failed=true WHERE bot=$1 AND uid=$2",
              [bot, row.uid],
            );
            continue;
          }
        }
        if (row.photo)
          await tg("sendPhoto", {
            chat_id: owner,
            photo: row.photo,
            caption: row.reply,
          });
        else await tg("sendMessage", { chat_id: owner, text: row.reply });
      } catch (e) {
        if (e.code && !e.telegram && !/^(22|23)\w{3}$/.test(e.code)) throw e;
        const delay = Math.max(
          e.retryAfter || 0,
          [0, 5, 30, 120, 600][row.attempts] ?? 600,
        );
        await db.query(
          `UPDATE fit3.inbox SET attempts=attempts+1,
          failed=attempts>=4 OR $3,retry_at=now()+make_interval(secs=>$4)
          WHERE bot=$1 AND uid=$2`,
          [bot, row.uid, !!e.permanent, delay],
        );
        error = e;
        if (e.retryAfter) break;
        continue;
      }
      await db.query(
        "UPDATE fit3.inbox SET sent=true,photo=NULL WHERE bot=$1 AND uid=$2",
        [bot, row.uid],
      );
    }
    return error;
  }
  async function tick(offset) {
    const previousError = await drain();
    if (previousError?.retryAfter) throw previousError;
    const updates = await tg("getUpdates", {
      offset,
      timeout: 25,
      allowed_updates: ["message"],
    });
    for (const u of updates) {
      const m = u.message;
      if (
        m?.chat?.type === "private" &&
        m.chat.id === owner &&
        m.from?.id === owner &&
        !m.from?.is_bot
      ) {
        const body =
          typeof m.text === "string"
            ? m.text.replaceAll("\0", " ").slice(0, 4096)
            : "";
        await db.query(
          `INSERT INTO fit3.inbox(bot,uid,owner,mid,at_time,body,voice)
          VALUES($1,$2,$3,$4,to_timestamp($5),$6,$7) ON CONFLICT DO NOTHING`,
          [
            bot,
            u.update_id,
            owner,
            m.message_id,
            m.date,
            body,
            m.voice
              ? {
                  file_id: m.voice.file_id,
                  file_size: m.voice.file_size,
                  duration: m.voice.duration,
                }
              : null,
          ],
        );
      }
      offset = u.update_id + 1;
    }
    if (!previousError?.retryAfter) {
      const failure = await drain();
      if (failure) throw failure;
    }
    if (previousError) throw previousError;
    return offset;
  }
  let tail = Promise.resolve();
  return (offset) => {
    const current = tail.then(() => tick(offset));
    tail = current.catch(() => {});
    return current;
  };
}
