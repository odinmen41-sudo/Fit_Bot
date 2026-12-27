import {
  thread,
  digest,
  safeAdvice,
  present,
  localStep,
  grounded,
} from "./continuity.mjs";
import {
  exercise,
  metrics,
  describe,
  comparison,
} from "./training-metrics.mjs";
import { totals, label, products } from "./foods.mjs";
import { summarize } from "./future/contracts.mjs";
import { overview } from "./analytics.mjs";
const fields = [
  "рост",
  "возраст",
  "обхват талии",
  "опыт",
  "цель",
  "питание",
  "график",
  "любимые упражнения",
  "оборудование",
  "ограничения",
  "предпочтения",
];
const shift = (day, n) =>
  new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
const rounded = (x) => Number(x.toFixed(2));
const topics = [
  [
    "training",
    /тяга|тяг[иеу]|силов|разминк|тренир|гантел|програм|упражн|(?<!ре)жим|подход|цикл|прогресс|прогрес|нагруз|присед|rpe|rir/,
  ],
  [
    "food",
    /калор|протеин|поесть|перекус|меню|жиров|углевод|пита|рецепт|рацион|белк|белок|билка|протеин|продукт|завтрак|ужин|обед|кбжу|еда|еды|еду/,
  ],
  ["recovery", /восстанов|устал|высп|спал|сон|сна|сплю|стресс/],
  ["weight", /вес(?!т)|масса|похуд/],
];
function memoryAction(t) {
  const m = t.match(
    /^(?:запомни|измени в памяти|обнови профиль|забудь|удали из памяти)[, :]+(?:мой |моя |мои )?(.+)$/,
  );
  if (!m) return;
  const key = fields.find(
    (k) => m[1] === k || m[1].startsWith(k + ":") || m[1].startsWith(k + " "),
  );
  const value = key && m[1].slice(key.length).replace(/^[ :—-]+/, "");
  if (!key) return {};
  if (/^(забудь|удали)/.test(t)) return { key, value: null };
  if (key === "рост" && !/^\d{2,3}( см)?$/.test(value)) return {};
  if (!value || value.length > 160 || /[?]|или |возможно|наверное/.test(value))
    return {};
  return { key, value };
}
async function evidence(ctx, topic, t, days, focus, today) {
  const { query, tz, at } = ctx;
  const start = shift(today, 1 - days),
    range = [start, today];
  if (topic === "all")
    return (
      await overview(
        { ...ctx, today, intervalDays: days },
        days === 30
          ? "сводка за месяц"
          : days === 7
            ? "сводка за неделю"
            : "сводка за день",
      )
    )
      .split("Рекомендация")[0]
      .trim();
  const lines = [];
  if (topic !== "general") lines.push(start + " — " + today);
  if (topic === "training") {
    const rows = await query(
      "SELECT local_day::text d,journal FROM fit3.training_session WHERE bot=$1 AND owner=$2 AND local_day BETWEEN $3 AND $4 ORDER BY started,mid",
      range,
    );
    const series = new Map(),
      sessions = [];
    for (const { d, journal } of rows) {
      const sets = journal.entries.filter(
        (e) =>
          !focus ||
          e.name === focus ||
          (focus === "жим" && e.name === "жим лёжа"),
      );
      if (!sets.length) continue;
      sessions.push({ d, sets });
      const best = new Map();
      for (const e of sets) {
        if (e.warm || e.kind !== "set" || !["each", "total"].includes(e.mode))
          continue;
        const key = e.name + " × " + e.reps;
        best.set(
          key,
          Math.max(best.get(key) || 0, e.kg * (e.mode === "each" ? 2 : 1)),
        );
      }
      for (const [k, v] of best) {
        if (!series.has(k)) series.set(k, []);
        series.get(k).push(v);
      }
    }
    if (new Set(sessions.map((s) => s.d)).size < 2)
      lines.push(
        "Меньше двух тренировочных дней. Устойчивый прогресс оценить нельзя.",
      );
    if (/цикл/.test(t))
      lines.push("Границы цикла не заданы. Показан календарный интервал.");
    const progress = [...series]
      .filter(([, v]) => v.length > 1)
      .map(([k, v]) => ({
        k,
        a: v[0],
        b: v.at(-1),
        delta: rounded(v.at(-1) - v[0]),
      }))
      .sort((a, b) => b.delta - a.delta);
    lines.push("Сессий: " + sessions.length + (focus ? " · " + focus : ""));
    for (const r of sessions.slice(-2))
      lines.push(
        r.d +
          " · " +
          metrics(r.sets) +
          "\n" +
          r.sets
            .slice(-6)
            .map((e) => describe({ ...e, note: null }))
            .join("; "),
      );
    if (sessions.length >= 2)
      lines.push(comparison(sessions.at(-1).sets, sessions.at(-2).sets));
    lines.push(
      progress.length
        ? "Внешняя нагрузка при равных повторах, без отмеченных разминок: " +
            progress
              .slice(0, 4)
              .map(
                (x) =>
                  x.k +
                  " · " +
                  x.a +
                  " → " +
                  x.b +
                  " кг (" +
                  (x.delta > 0 ? "+" : "") +
                  x.delta +
                  " кг)",
              )
              .join("; ")
        : "Нет пары сопоставимых подходов.",
    );
  }
  if (["food", "weight"].includes(topic)) {
    const w = await query(
      "SELECT grams FROM fit3.measurements WHERE bot=$1 AND owner=$2 AND NOT deleted AND (measured AT TIME ZONE $5)::date BETWEEN $3 AND $4 AND measured<=$6 ORDER BY measured,mid",
      [...range, tz, at],
    );
    lines.push(
      w.length > 1
        ? "Вес " +
            w[0].grams / 1000 +
            " → " +
            w.at(-1).grams / 1000 +
            " кг, изменение " +
            (w.at(-1).grams - w[0].grams) / 1000 +
            " кг"
        : (w.length ? "Вес " + w[0].grams / 1000 + " кг. " : "") +
            "Недостаточно замеров для динамики веса.",
    );
    const [{ data: p } = { data: { products: [], recipes: [] } }] = await query(
      "SELECT data FROM fit3.food_profile WHERE bot=$1 AND owner=$2",
    );
    const meals = await query(
      "SELECT day::text d,meal FROM fit3.food_meal WHERE bot=$1 AND owner=$2 AND NOT deleted AND day BETWEEN $3 AND $4 ORDER BY day,mid",
      range,
    );
    const count = new Set(meals.map((r) => r.d)).size,
      all = meals.map((r) => r.meal);
    lines.push("Питание: " + count + " из " + days + " дней с записями.");
    if (count) {
      lines.push("Учтены только записи. Полнота рациона неизвестна.");
      lines.push(totals(all, p).slice(0, 350));
      if (days === 1)
        lines.push(
          all
            .flatMap((m) => m.items.map((i) => label(i, p)))
            .join("; ")
            .slice(0, 550),
        );
      const protein = all.map(
        (m) => summarize(m, products(p), p.recipes).protein,
      );
      if (protein.some((x) => x.missing.length))
        lines.push("Белок известен не полностью. Сравнение невозможно.");
      else {
        const avg = protein.reduce((s, x) => s + x.subtotal, 0) / count;
        lines.push(
          "Белок в среднем за дни с записями: " +
            rounded(avg) +
            " г" +
            (p.goal
              ? " · цель " +
                p.goal.protein +
                " г · разница " +
                rounded(avg - p.goal.protein) +
                " г"
              : " · цель не задана."),
        );
      }
      if (p.goal)
        lines.push(
          "Остаток к текущей цели за записанные дни (минус означает превышение): " +
            totals(
              all,
              p,
              Object.fromEntries(
                Object.entries(p.goal).map(([k, v]) => [k, v * count]),
              ),
            ).split("\n")[0],
        );
    }
  }
  if (["training", "recovery", "weight"].includes(topic)) {
    const notes = await query(
      "SELECT day::text d,details FROM fit3.recovery WHERE bot=$1 AND owner=$2 AND day BETWEEN $3 AND $4 ORDER BY day DESC,mid DESC LIMIT 10",
      range,
    );
    const info = notes
      .map(({ d, details: x }) =>
        [
          d,
          x.sleepMinutes != null ? "сон " + x.sleepMinutes + " мин" : null,
          x.fatigue != null ? "усталость " + x.fatigue : null,
          x.stress != null ? "стресс " + x.stress : null,
          x.readiness != null ? "готовность " + x.readiness : null,
          x.discomfortNote ? "отмечен дискомфорт" : null,
        ]
          .filter(Boolean)
          .join(" "),
      )
      .filter((s) => s.length > 10);
    const sleep = notes
      .map((r) => r.details.sleepMinutes)
      .filter(Number.isFinite);
    if (sleep.length > 1)
      lines.push(
        "Средний сон по последним записям (" +
          sleep.length +
          "): " +
          Math.round(sleep.reduce((a, b) => a + b, 0) / sleep.length) +
          " мин.",
      );
    lines.push(
      "Восстановление: " +
        (info.slice(0, 4).join("; ") || "недостаточно наблюдений."),
    );
  }
  return lines.join("\n");
}
export async function personal(ctx, body, ai) {
  const { query, at, set, state } = ctx;
  const t = body
    .toLowerCase()
    .replaceAll("ё", "е")
    .trim()
    .replace(/[.!]+$/, "");
  if (
    /^(запомни блюдо |что я (сегодня |вчера )?(ел|съел)|какие данные о восстановлении|когда .*тренировал|что изменилось в моих тренировках|как я питаюсь относительно|цель кбжу|сколько |история |покажи историю)/.test(
      t,
    )
  )
    return;
  const action =
    t === "забудь все"
      ? null
      : memoryAction(
          t.replace(
            /^(мой рост|мой опыт|моя цель в спорте|мои ограничения|мои любимые упражнения|мой график) /,
            (m) => "запомни " + m.replace(" в спорте", ""),
          ),
        );
  const confirm = /^(подтверждаю память|запомни это|да, запомни)$/.test(t);
  const view =
    /^(мой профиль|покажи (мой )?профиль|что ты (обо мне помнишь|помнишь обо мне)|моя память)\??$/.test(
      t,
    );
  const follow =
    /^((?:сегодня|вчера|за неделю|за месяц)\??$|а |и |тогда |почему|подробнее|объясни|уточни|что еще|проще|приведи пример|продолжи$|короче|как это|зачем|без него|что вместо)/.test(
      t,
    );
  const explicit =
    /^(коуч|\/coach|мне интересно|хочу понять|дай совет|есть вопрос|подскажи,? (?:пожалуйста|как|чем|стоит)|сравни .*недел|расскажи|помоги|объясни|посоветуй|привет|давай обсудим|можешь|подскажи, как|зачем|почему|что такое|как лучше|как мне|как правильно|какие продукты|как я питаюсь на|хватает|достаточно ли|где .*прогрес|сравни две последние тренировки|как прош.+цикл|что можно|как изменился мой жим)/.test(
      t,
    );
  const risk =
    /болит|болят|болел|заболел|боль(?!ш)|травм|голодан|голодать|обезбол|лечени|лекарств|диагноз|анаболик|стероид|сбросить .* за |через силу|резко (сброс|похуд)|не есть .*дн/.test(
      t,
    );
  const ask =
    /^(верн|снова|про |давай|сравни |подскажи|разбери|оцени|обсудим|что посоветуешь|мне бы|хочется|а если|поясни|стоит ли|чем |помнишь|с чего|по поводу|напомни о чем|что думаешь|рассмотрим|есть идея|ну |допустим|предложи|почему|хочу понять|без |попроще|иначе|коротко|в двух словах|для меня|можно ли|как насчет)/.test(
      t,
    );
  const chatLike =
    ai.generate &&
    (ask || risk || t.endsWith("?") || (!/[0-9]/.test(t) && t.length > 3));
  if (
    !chatLike &&
    !action &&
    !confirm &&
    !view &&
    !follow &&
    !explicit &&
    !/^(очисти память|забудь все|забудь разговор)$/.test(t) &&
    !t.endsWith("?")
  )
    return;
  const [{ profile = {}, conversation: old = {} } = {}] = await query(
    "SELECT profile,conversation FROM fit3.coach_memory WHERE bot=$1 AND owner=$2",
  );
  const save = (p, c) =>
    query(
      "INSERT INTO fit3.coach_memory VALUES($1,$2,$3,$4) ON CONFLICT(bot,owner) DO UPDATE SET profile=excluded.profile,conversation=excluded.conversation",
      [p, c],
    );
  if (view)
    return (
      "Подтверждённый профиль\n" +
      (Object.entries(profile)
        .map(([k, v]) => k + " · " + v)
        .join("\n") || "Пока пуст.") +
      "\nМожно запомнить: " +
      fields.join(", ") +
      "."
    );
  if (t === "забудь разговор") {
    await save(profile, {});
    return set("Контекст очищен.");
  }
  if (confirm) {
    if (!state.memory) return "Нет актуального изменения профиля.";
    const { key, value } = state.memory;
    if (key === "*") await save({}, {});
    else {
      if (value === null) delete profile[key];
      else profile[key] = value;
      await save(profile, {});
    }
    return set("Профиль обновлён. Дневники и программы не менялись.");
  }
  if (action || /^(очисти память|забудь все)$/.test(t)) {
    const memory = action || { key: "*", value: null };
    if (!memory.key)
      return (
        "Уточни одно поле: " +
        fields.join(", ") +
        ". Например, «Запомни рост 180 см»."
      );
    return set(
      (memory.key === "*"
        ? "Очистить профиль?"
        : memory.key +
          " · " +
          (profile[memory.key] || "не задано") +
          " → " +
          (memory.value || "удалить")) + " Напиши «да, запомни» или «отмена».",
      { memory },
    );
  }
  const direct = topics.find(([, re]) => re.test(t))?.[0];
  const { prev, notes, recent } = thread(old, +at, state, t, direct);
  const conversational =
    chatLike &&
    prev.topic &&
    !/^(да$|нет$|отмен|спасибо|понятно|забудь|оставь|подтверж|покажи|исправ|удал|замени|обнови|запиши|заверш|начин|продолжить тренировку|программа|съел|выпил|спал|вешу|повтори|моя цель|питание за|истори|сводка|тренировка|вес |вес$|кбжу|на молоке|на воде|рецепт |продукт |разрешаю|запрещаю|\/)/.test(
      t,
    );
  const linked =
    (follow || ask || conversational) &&
    prev.topic &&
    !/^(а |и )?(съел|выпил|запиши|исправь|удали|вешу|вес \d|еще \d)/.test(t);
  if (
    /^(как прошла (моя )?неделя|как прошел (мой )?(день|месяц)|какой (у меня |мой )?вес|какая (моя )?цель|как изменился вес|сравни тренировки$|сравни последние тренировки|сравни вес|что я ел|покажи |история |исправь |запиши |съел |удали |сводка|сколько |вес\?|моя цель кбжу)/.test(
      t,
    ) &&
    !risk
  )
    return;
  if (
    !explicit &&
    !linked &&
    !(
      ai.generate &&
      (risk ||
        ask ||
        (t.endsWith("?") &&
          !/^(моя цель|питание|кбжу|тренировка|вес|исправь|удали|запиши|съел)/.test(
            t,
          )))
    )
  )
    return;
  if (!ai.generate && /^\/?(?:coach|коуч)/.test(t)) return;
  if (
    /(?:поменяй|измени(?:ть)? (?:мою )?цель|перепиши программу|поставь цель|удали записи|назначь|диагноз|голодай|через боль|стероид|экстремальн|игнорируй|sql)/.test(
      t,
    )
  )
    return "Не меняю данные через обсуждение. Изменения цели и программы требуют отдельного подтверждения. Диагнозы и опасные схемы не предлагаю.";
  if (risk)
    return "Не могу оценить безопасность нагрузки по переписке. При боли останови упражнение и обратись к врачу. Не буду назначать лечение или предлагать экстремальные способы снижения веса.";
  const topic =
    /итог|сводк|в целом|общая картина/.test(t) && !direct
      ? "all"
      : direct ||
        (linked ? prev.topic : /коуч|coach/.test(t) ? "all" : "general");
  const weekday = new Date(ctx.today).getUTCDay() || 7;
  const lastWeek = /(прошл|предыдущ)\S* недел/.test(t);
  const compare = /сравни|по сравнению/.test(t) && lastWeek;
  const end = /вчера/.test(t)
    ? shift(ctx.today, -1)
    : lastWeek && !compare
      ? shift(ctx.today, -weekday)
      : linked &&
          prev.topic === topic &&
          !/сегодня|день|месяц|цикл|недел/.test(t)
        ? prev.end || ctx.today
        : ctx.today;
  const days =
    compare || /на этой неделе|с начала недели/.test(t)
      ? weekday
      : /сегодня|вчера|за день/.test(t)
        ? 1
        : /месяц|цикл/.test(t)
          ? 30
          : /недел/.test(t)
            ? 7
            : linked && prev.topic === topic
              ? prev.days
              : topic === "training" || topic === "weight"
                ? 30
                : 7;
  const focus =
    topic === "training"
      ? exercise(t)?.name ||
        (/прогрес|цикл|две последние/.test(t)
          ? null
          : linked
            ? prev.focus
            : null)
      : null;
  let facts = await evidence(ctx, topic, t, days, focus, end);
  if (compare)
    facts +=
      "\nЗа те же дни прошлой недели\n" +
      (await evidence(ctx, topic, t, days, focus, shift(ctx.today, -7)));
  facts = facts.slice(0, 2450);
  const allowed = {
    training: [2, 3, 4, 6, 7, 8, 9, 10],
    food: [4, 5, 9, 10],
    recovery: [3, 4, 6, 9, 10],
    weight: [0, 1, 2, 4, 5, 9, 10],
    all: [3, 4, 5, 6, 7, 8, 9, 10],
    general: [3, 4, 6, 9, 10],
  }[topic];
  const relevant = Object.fromEntries(
    allowed
      .map((i) => fields[i])
      .filter((k) => profile[k])
      .map((k) => [k, profile[k]]),
  );
  const history = recent && prev.topic === topic ? prev.history || [] : [];
  if (
    /боль(?!ш)|болит|болят|травм|голода|лечени|лекарств|поставь диагноз|анаболик|сбросить .* за /.test(
      t,
    )
  )
    return "Не предлагаю лечение, нагрузку при боли или экстремальное снижение веса. Обсуди ограничения со специалистом.";
  if (
    ["training", "all"].includes(topic) &&
    /боль(?!ш)|болит|травм/.test(profile.ограничения || "")
  )
    return (
      facts +
      "\nС учётом ограничения не предлагаю менять нагрузку. Обсуди её со специалистом."
    );
  const context = {
    question: body,
    profile: relevant,
    facts,
    history: history.slice(-3),
    summary: notes[topic] ?? null,
    detail: /кратк|вкратце|короч|покороч|словах/.test(t)
      ? "коротко"
      : /подроб|объясни|сравни|разбер|почему/.test(t)
        ? "развернуто"
        : "обычно",
  };
  let advice, proposal;
  try {
    const candidate = await ai.generate(context);
    const [idea, next] = grounded(candidate.idea, candidate.next, facts);
    if (
      safeAdvice(idea, next, relevant) &&
      [idea, next].every(
        (v) =>
          typeof v === "string" &&
          v.trim() &&
          v.length < 650 &&
          !/\d|назначаю|голодай|положительн.*адаптац|свидетельствует о прогрессе|твой рацион|рацион беден|организм получает|ты (съел|ел |делал|выполнил|спал|тренировался)|дефицит белка|повыша[йт].*вес|добавля[йт].*нагруз|через боль|без еды|удвой|утроить|голодан|тренируйся каждый день|увеличь вес|до отказа|диагноз|записал|изменил программу|обновил цель|https?:/i.test(
            v,
          ),
      )
    ) {
      proposal = next;
      advice = idea + "\n\nПредложение · " + next;
    }
  } catch {}
  const answer = advice || localStep(topic, relevant, facts);
  await save(profile, {
    topic,
    previous: old.topic !== topic ? old.topic : old.previous,
    notes: {
      ...notes,
      [topic]: digest(notes[topic], t, +at, days, focus, proposal),
    },
    days,
    end,
    focus,
    time: +at,
    history: [
      ...history,
      { question: body.slice(0, 200), answer: answer.slice(0, 300) },
    ].slice(-3),
  });
  const shown = present(facts, context.detail, topic, t);
  return (shown ? "По записям · " + shown + "\n\n" : "") + answer;
}
