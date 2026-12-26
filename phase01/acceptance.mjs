// The guide only inspects the result. It never supplies input to the router.
export const cases = [
  ["Сегодня вешу 82,4 кг", /Записал.*82,4/],
  ["Ой, ошибся, на самом деле 82,1", /Исправить.*82,1/],
  ["Да, верно", /Исправил.*82,1/],
  ["Удали последний вес", /Удалить.*82,1/],
  ["Нет, оставь как было", /Отменил/],
  ["Покажи историю веса", /82,1 кг/],
  ["На завтрак съел 250 граммов овсянки", /на воде.*на молоке/],
  ["На молоке", /ккал 255/],
  ["Ещё 200 г грудки и 150 г риса", /ккал 448/],
  ["Поправь рис, было 200 граммов", /Исправлено.*рис[\s\S]*ккал 506/],
  ["Мой рецепт плов: 100 г сухого риса, 200 г грудки; выход 600 г", /плов v1/],
  ["Съел 300 г плова", /ккал 309/],
  ["Что я сегодня ел?", /ккал 1070[\s\S]*плов/],
  ["Спал три часа, чувствую себя нормально", /180 мин/],
  ["Сегодня усталость 7 из 10, стресс 4 из 10", /Сохранено.*усталость/],
  ["Начинаем тренировку груди", /Начали/],
  ["Жим лёжа 60 на 8", /480 кг/],
  ["80 на 5", /880 кг/],
  ["Последний подход был тяжёлый, RPE 8", /#2 .*RPE 8/],
  ["Исправь последний на 85", /905 кг/],
  ["Теперь жим гантелей по 24 кг, 3 по 10", /2345 кг/],
  ["Кардио 30 минут", /30 мин/],
  ["Тренировка закончена", /Подходов: 5.*2345 кг.*30 мин/],
  ["Какие данные о восстановлении у нас есть?", /усталость[\s\S]*Спал/i],
  [
    "Как прошла моя неделя?",
    /82[.,]1 кг[\s\S]*2345 кг[\s\S]*180 мин[\s\S]*1070/,
  ],
  ["Разрешаю голос Groq", /включено/],
  ["Покажи историю веса", /Распознано: .*истори.*вес/i],
  ["Подтверждаю голос", /82,1 кг/],
  [
    "Коуч, подведи итоги недели",
    /2345 кг[\s\S]*1070[\s\S]*(?:выбор AI|Предложение ·)/,
  ],
];
export function prompt(n) {
  if (n > cases.length)
    return "Все шаги выполнены. Идёт проверка доставки и базы.";
  const hint =
    n === 26
      ? "Тестовое аудио будет передано Groq (до 90 с и 4 МБ). Текст останется в чате. Если согласен, отправь только последнюю строку.\n"
      : n === 27
        ? "🎙 Отправь голосовое сообщение: "
        : n === 28
          ? "Если расшифровка верна, отправь только последнюю строку.\n"
          : "";
  return (
    "Тест " + n + "/" + cases.length + " · " + hint + "\n" + cases[n - 1][0]
  );
}
export async function initGuide(db) {
  await db.query(
    "CREATE TABLE IF NOT EXISTS fit3.acceptance(uid bigint PRIMARY KEY,step int NOT NULL,passed boolean NOT NULL,voice boolean NOT NULL,actual text NOT NULL)",
  );
}
export async function checkStep(db, row, payload) {
  const {
    rows: [{ n }],
  } = await db.query(
    "SELECT count(*)::int+1 n FROM fit3.acceptance WHERE passed",
  );
  const actual = payload.reply;
  const command = row.body.trim().toLowerCase();
  // Revocation must always commit. Neither consent nor a failed transcript
  // may advance the guide when the user requests cancellation.
  if (command === "/voiceoff" || (n === 28 && /^(отмена|нет)$/.test(command))) {
    if (n === 27 || n === 28)
      await db.query(
        "UPDATE fit3.acceptance SET passed=false WHERE step >= $1",
        [command === "/voiceoff" ? 26 : 27],
      );
    payload.reply =
      actual +
      "\n\n" +
      prompt([27, 28].includes(n) ? (command === "/voiceoff" ? 26 : 27) : n);
    return;
  }
  if (
    n === 28 &&
    command === "подтверждаю голос" &&
    actual.startsWith("Нет актуальной")
  ) {
    await db.query("UPDATE fit3.acceptance SET passed=false WHERE step=27");
    payload.reply = actual + "\n" + prompt(27);
    return;
  }
  if (
    n > cases.length ||
    ["/start", "/voice", "продолжить тест", "какой шаг?"].includes(command)
  ) {
    await db.query("ROLLBACK TO SAVEPOINT before_case");
    delete payload.photo;
    payload.reply = (command === "/voice" ? actual + "\n" : "") + prompt(n);
    return;
  }
  let ok =
    !!cases[n - 1] &&
    cases[n - 1][1].test(actual) &&
    !!row.voice === (n === 27);
  if (ok) {
    const {
      rows: [s],
    } = await db.query(`SELECT
 (SELECT array_agg(grams) FROM fit3.measurements WHERE NOT deleted) weights,
 (SELECT count(*)::int FROM fit3.food_meal WHERE NOT deleted) meals,
 (SELECT count(*)::int FROM fit3.recovery) notes,
 (SELECT count(*)::int FROM fit3.recovery WHERE details->>'sleepMinutes'='180') sleep,
 (SELECT count(*)::int FROM fit3.recovery WHERE details->>'fatigue'='7' AND details->>'stress'='4') scores,
 (SELECT data->'recipes'->0->>'name' FROM fit3.food_profile LIMIT 1) recipe,
 (SELECT count(*)::int FROM fit3.training_session) sessions,
 (SELECT journal FROM fit3.training_session ORDER BY started DESC LIMIT 1) journal,
 (SELECT count(*)::int FROM fit3.training_session WHERE finished IS NOT NULL) done`);
    ok =
      s.weights?.length === 1 &&
      s.weights[0] === (n < 3 ? 82400 : 82100) &&
      s.meals === (n < 8 ? 0 : n < 9 ? 1 : n < 12 ? 2 : 3) &&
      s.notes === (n < 14 ? 0 : n < 15 ? 1 : 2) &&
      s.done === (n >= 23 ? 1 : 0);
    if (n >= 11) ok = ok && s.recipe === "плов";
    if (n >= 14) ok = ok && s.sleep === 1;
    if (n >= 15) ok = ok && s.scores === 1;
    ok = ok && s.sessions === (n < 16 ? 0 : 1);
    if (n >= 16)
      ok =
        ok &&
        s.journal?.entries.length ===
          (n < 17 ? 0 : n < 18 ? 1 : n < 21 ? 2 : n < 22 ? 5 : 6);
    if (n >= 20) ok = ok && s.journal.entries[1].kg === 85;
    if (n >= 21)
      ok =
        ok &&
        s.journal.entries
          .slice(2, 5)
          .every((e) => e.kg === 24 && e.mode === "each" && e.reps === 10);
    if (n >= 22) ok = ok && s.journal.entries[5].minutes === 30;
    if (n >= 19) ok = ok && s.journal.entries[1].rpe === 8;
  }

  if (ok && n === 28)
    await db.query("UPDATE fit3.speech SET enabled=false,draft=NULL");
  if (!ok) await db.query("ROLLBACK TO SAVEPOINT before_case");
  await db.query("INSERT INTO fit3.acceptance VALUES($1,$2,$3,$4,$5)", [
    row.uid,
    n,
    !!ok,
    !!row.voice,
    actual,
  ]);
  payload.reply =
    (ok
      ? actual
      : "Шаг не пройден. Изменения отменены. Ответ до отката: " +
        actual.slice(0, 600)) +
    "\n\n" +
    prompt(ok ? n + 1 : n);
  delete payload.photo;
}
