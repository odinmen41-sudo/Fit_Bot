import { totals } from "./foods.mjs";
import { metrics } from "./training-metrics.mjs";
export async function overview(
  { query, today, tz, at, intervalDays },
  body,
  ai,
) {
  const t = body.trim().toLowerCase().replaceAll("ё", "е");
  if (/^когда .*тренировал[а]? ноги/.test(t)) {
    const [last] = await query(
      `SELECT local_day::text d FROM fit3.training_session WHERE bot=$1 AND owner=$2 AND EXISTS(SELECT 1 FROM jsonb_array_elements(journal->'entries') e WHERE e->>'kind'='set' AND (e->>'name' IN ('присед','жим ногами') OR journal->>'title' ~ '(^| )ног(и)?( |$)')) ORDER BY started DESC LIMIT 1`,
    );
    return last
      ? "Последняя записанная тренировка ног · " + last.d
      : "Не нашёл записанных подходов для ног.";
  }
  if (
    !/^(?:коуч|\/coach|сводка|моя сводка|итоги за|как прош(?:ла|ел) (?:мо[йя] )?(?:недел|день|месяц)|как я питаюсь относительно|покажи сводку)/.test(
      t,
    )
  )
    return;
  const days =
    intervalDays ?? (/месяц|30 дн/.test(t) ? 30 : /недел|7 дн/.test(t) ? 7 : 1);
  const start = new Date(Date.parse(today) - (days - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
  const range = [start, today];
  const weights = await query(
    "SELECT grams FROM fit3.measurements WHERE bot=$1 AND owner=$2 AND NOT deleted AND (measured AT TIME ZONE $5)::date BETWEEN $3 AND $4 AND measured<=$6 ORDER BY measured,mid",
    [...range, tz, at],
  );
  const meals = await query(
    "SELECT day::text d,meal FROM fit3.food_meal WHERE bot=$1 AND owner=$2 AND NOT deleted AND day BETWEEN $3 AND $4",
    range,
  );
  const [{ data: p } = { data: { products: [], recipes: [] } }] = await query(
    "SELECT data FROM fit3.food_profile WHERE bot=$1 AND owner=$2",
  );
  const workouts = await query(
    "SELECT journal FROM fit3.training_session WHERE bot=$1 AND owner=$2 AND local_day BETWEEN $3 AND $4",
    range,
  );
  const entries = workouts.flatMap((r) => r.journal.entries);
  const notes = await query(
    "SELECT day::text d,details FROM fit3.recovery WHERE bot=$1 AND owner=$2 AND day BETWEEN $3 AND $4 ORDER BY day,mid",
    range,
  );
  const sleep = notes.filter((x) => x.details.sleepMinutes != null);
  const lines = [
    "Факты · " + start + " — " + today,
    "Вес: " +
      (!weights.length
        ? "нет замеров"
        : weights.length === 1
          ? weights[0].grams / 1000 + " кг, один замер"
          : weights[0].grams / 1000 +
            " → " +
            weights.at(-1).grams / 1000 +
            " кг, изменение " +
            (weights.at(-1).grams - weights[0].grams) / 1000 +
            " кг"),
    "Тренировки: " +
      (entries.length ? metrics(entries) : "нет выполненных записей"),
    "Восстановление: " +
      (notes.length
        ? new Set(notes.map((x) => x.d)).size + " дн. с наблюдениями"
        : "нет данных") +
      (sleep.length
        ? " · последний сон " + sleep.at(-1).details.sleepMinutes + " мин"
        : ""),
  ];
  const count = new Set(meals.map((x) => x.d)).size;
  const all = meals.map((x) => x.meal);
  const food = totals(all, p);
  lines.push("Питание: " + count + " из " + days + " дн. с записями");
  if (count) {
    lines.push(food.slice(0, 350));
    if (p.goal) {
      const target = Object.fromEntries(
        Object.entries(p.goal).map(([k, v]) => [k, v * count]),
      );
      lines.push(
        "Остаток к текущей цели за дни с записями (минус — превышение) · " +
          totals(all, p, target).split("\n")[0],
      );
    } else lines.push("Цель не задана.");
  }
  const options = {
    log_weight:
      weights.length < 2 ? "Для динамики нужны два замера веса." : null,
    log_food:
      count < days || food.includes("Неполные")
        ? "Проверь пропуски в дневнике питания."
        : null,
    log_recovery: !sleep.length
      ? "Добавь продолжительность сна, если хочешь отслеживать восстановление."
      : null,
    log_training: !entries.length
      ? "Отметь выполненные упражнения, если они были."
      : null,
  };
  const allowed = Object.keys(options).filter((k) => options[k]);
  let choice;
  if (/^(коуч|\/coach)/.test(t) && allowed.length) {
    try {
      choice = await ai(
        "Choose one applicable diary recommendation: " +
          JSON.stringify({
            days,
            measurements: weights.length,
            mealDays: count,
            trainingEntries: entries.length,
            sleepRecords: sleep.length,
            allowed,
          }),
        { topic: "coach" },
      );
    } catch {}
  }
  const selected = allowed.includes(choice) ? choice : allowed[0];
  lines.push(
    "Рекомендация " +
      (allowed.includes(choice) ? "(выбор AI)" : "(локально)") +
      " · " +
      (options[selected] || "Сравни записи за одинаковые периоды."),
  );
  lines.push(
    "Пропуски не показывают, как ты себя чувствовал. Причины изменений неизвестны.",
  );
  return lines.join("\n");
}
