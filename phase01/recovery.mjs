const words =
  "ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать".split(
    " ",
  );
export const recoveryView = (rows) =>
  rows.length
    ? rows.map((r) => r.date + " · " + r.note).join("\n")
    : "Нет записей о восстановлении. Готовность неизвестна.";
export async function recovery({ query, set, today, mid }, body) {
  const t = body.toLowerCase().replaceAll("ё", "е").trim();
  if (
    t === "/recovery" ||
    /истори.*(?:восстанов|самочув|сна)|данные о восстанов|как я спал|покажи восстанов/.test(
      t,
    )
  ) {
    return recoveryView(
      await query(
        "SELECT day::text AS date,note FROM fit3.recovery WHERE bot=$1 AND owner=$2 ORDER BY day DESC, mid DESC LIMIT 15",
      ),
    );
  }
  if (
    !/спал|сон |качеств[ао] сна|усталост|стресс|готовность|болезненност|тянет|болит|болят|дискомфорт|травм|пульс|давление|чувствую себя|самочувствие|восстановление:/.test(
      t,
    )
  )
    return;
  if (
    /\?|диагноз|посоветуй|назначь|что делать|лекарств|планирую|завтра|хочу|если |надо |нужно /.test(
      t,
    )
  )
    return "Не записал. Могу сохранить наблюдение, но не определяю диагноз или допустимую нагрузку.";
  const details = {};
  const sleep = t.match(
    /(?:спал[аи]?|сон)[: ]+([а-я]+|\d+(?:[.,]\d+)?)\s*(?:час[а-я]*|ч)(?:\s+(\d+)\s*мин)?/,
  );
  if (sleep) {
    const h = Number(sleep[1].replace(",", ".")),
      mins = +(sleep[2] || 0);
    const hours = Number.isFinite(h) ? h : words.indexOf(sleep[1]);
    if (hours < 0 || hours + mins / 60 > 24 || mins >= 60)
      return "Уточни длительность сна в часах и минутах.";
    details.sleepMinutes = Math.round(hours * 60) + mins;
  }
  for (const [key, pattern] of Object.entries({
    quality: "качество сна",
    fatigue: "усталость",
    stress: "стресс",
    readiness: "готовность(?: к тренировке)?",
    soreness: "(?:мышечная )?болезненность",
  })) {
    const score = t.match(
      new RegExp(pattern + "[: ]+(\\d+)(?: из (\\d+)|/(\\d+))?"),
    );
    if (score) {
      if (+score[1] > 10 || +(score[2] || score[3] || 10) !== 10)
        return "Уточни оценку от 0 до 10.";
      details[key] = +score[1];
    }
  }
  const pulse = t.match(/пульс[: ]+(\d+)/);
  if (pulse) details.pulse = +pulse[1];
  const bp = t.match(/давление[: ]+(\d+)\s*(?:\/|на)\s*(\d+)/);
  if (bp) details.bp = [+bp[1], +bp[2]];
  if (/тянет|болит|болят|дискомфорт|травм/.test(t))
    details.discomfortNote = body;
  const date = /^вчера /.test(t)
    ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
    : today;
  await query("INSERT INTO fit3.recovery VALUES($1,$2,$3,$4,$5,$6)", [
    mid,
    date,
    details,
    body,
  ]);
  if (/^самочувствие/.test(t))
    await query(
      "UPDATE fit3.training_session SET journal=jsonb_set(journal,'{notes}',(journal->'notes') || jsonb_build_array($3::text)) WHERE bot=$1 AND owner=$2 AND finished IS NULL AND coalesce(journal->>'activeDay',local_day::text)=$4",
      [body, today],
    );
  return set(
    "Сохранено · " +
      date +
      " · " +
      body +
      (details.sleepMinutes != null
        ? " · сон " + details.sleepMinutes + " мин"
        : ""),
    { topic: "recovery" },
  );
}
