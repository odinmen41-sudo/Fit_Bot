import { worker } from "../core.mjs";
export async function populate(db, bot, owner, now = Date.now()) {
  if (
    !(
      await db.query(
        "SELECT current_database() ~ '^fit_uat_10[0-9]{13}$' AND NOT EXISTS(SELECT 1 FROM fit3.inbox) ok",
      )
    ).rows[0].ok
  )
    throw Error();
  let seq = -500,
    queue = [];
  const emit = worker(
    db,
    bot,
    owner,
    async (method) => (method === "getUpdates" ? queue.splice(0) : {}),
    async () => "unknown",
    "UTC",
  );
  const say = async (offset, text) => {
    const id = ++seq;
    queue.push({
      update_id: id,
      message: {
        date: Math.floor(now / 1000) - offset * 86400 + id,
        chat: { type: "private", id: owner },
        from: { id: owner },
        message_id: id,
        text,
      },
    });
    await emit();
  };
  await say(28, "Цель КБЖУ 2200 120 80 250");
  for (let d = 27; d >= 0; d--) {
    if (d % 2 === 0)
      await say(d, "Вес " + (81000 + 50 * d + (d % 3) * 100) / 1000 + " кг");
    if (d % 5 !== 2)
      await say(d, "Съел " + (d % 2 ? 200 : 250) + " г грудки и 150 г риса");
    if (d % 5 !== 2) await say(d, "Съел 100 г банана и 200 г овсянки на воде");
    if (d % 4 !== 1) await say(d, "Спал " + (6 + (d % 3)) + " часов");
    if (d % 7 === 1 || d % 7 === 4) {
      await say(d, "Начинаем тренировку груди");
      await say(
        d,
        "Жим лёжа " +
          (60 + Math.floor((27 - d) / 7) * 2.5) +
          " на 8 RPE " +
          (d % 2 ? 7 : 8),
      );
      await say(d, "Жим гантелей по 20 кг, 2 по 10");
      await say(d, "Тренировка закончена");
    }
  }
  await db.query(
    "INSERT INTO fit3.coach_memory(bot,owner,profile) VALUES ($1,$2,$3)",
    [
      bot,
      owner,
      {
        цель: "стать сильнее в жиме и сохранить вес",
        опыт: "два года силовых",
        питание: "без молочных продуктов по вкусу",
        оборудование: "скамья, гантели, штанга",
        график: "вторник и пятница",
        предпочтения: "простые блюда без долгой готовки",
      },
    ],
  );
  await db.query("DELETE FROM fit3.dialog");
  const result = (
    await db.query(
      "SELECT (SELECT count(*)::int FROM fit3.measurements) weights,(SELECT count(*)::int FROM fit3.training_session WHERE finished IS NOT NULL AND jsonb_array_length(journal->'entries')=3) sessions,(SELECT count(*)::int FROM fit3.recovery) sleep,(SELECT count(*)::int FROM fit3.food_meal) meals,(SELECT count(*)::int FROM fit3.inbox WHERE NOT sent) pending",
    )
  ).rows[0];
  if (
    result.sessions !== 8 ||
    result.weights !== 14 ||
    result.sleep !== 21 ||
    result.meals !== 44 ||
    result.pending !== 0
  )
    throw Object.assign(Error(), { counts: result });
  await db.query(`CREATE TABLE fit3.quality(uid bigint primary key, blocked boolean NOT NULL);
 CREATE FUNCTION fit3.protect() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture frozen' USING ERRCODE='P1010'; END; $$;`);
  for (const table of [
    "measurements",
    "versions",
    "training_session",
    "program",
    "food_meal",
    "food_profile",
    "recovery",
  ])
    await db.query(
      "CREATE TRIGGER freeze_fixture BEFORE INSERT OR UPDATE OR DELETE ON fit3." +
        table +
        " FOR EACH ROW EXECUTE FUNCTION fit3.protect()",
    );
  await db.query(
    "CREATE TRIGGER freeze_fixture BEFORE UPDATE ON fit3.coach_memory FOR EACH ROW WHEN(NEW.profile IS DISTINCT FROM OLD.profile) EXECUTE FUNCTION fit3.protect()",
  );
  return result;
}
