import {
  exercise,
  effort,
  strength,
  cardio,
  describe,
  metrics,
  records,
  comparison,
} from "./training-metrics.mjs";
const clean = (s) =>
  s
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/(\d),(?=\d)/g, "$1.")
    .replace(/[.!]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
const help =
  "Начни с «Начинаем тренировку груди». Затем «Жим лёжа 60 на 8», «80 на 5», «RPE 8», «Кардио 30 минут». Команды: текущая тренировка, история тренировок, рекорды, заверши тренировку.";
const list = (entries) =>
  entries.map((e) => "#" + e.id + " " + describe(e)).join("\n");
const summary = (r) =>
  [
    r.date +
      " · " +
      r.journal.title +
      (r.finished ? " · завершена" : " · открыта"),
    metrics(r.journal.entries),
    list(r.journal.entries),
    ...r.journal.notes,
  ]
    .filter(Boolean)
    .join("\n");
const stale =
  "Есть незавершённая тренировка предыдущего дня. Напиши «Продолжить тренировку», «Заверши тренировку» или «Новая тренировка». Данные не добавлены.";
const sessionQuery =
  "SELECT mid,local_day::text AS date,finished,journal FROM fit3.training_session WHERE bot=$1 AND owner=$2 ";
export async function training({ query, set, state, today, at, mid }, raw, ai) {
  let t = clean(raw).replace(/^эллипс, /, "эллипс ");
  const plan = t.match(/^программа ([^:]{1,60}?)(?: v(\d+)|: (.+))?$/);
  if (plan?.[3])
    return set(
      "План «" +
        plan[1] +
        "»: " +
        plan[3] +
        ". Подтверди фразой «Подтверждаю программу».",
      { program: { name: plan[1], plan: plan[3] } },
    );
  if (t === "подтверждаю программу") {
    if (!state.program) return "Нет актуального проекта программы.";
    const { name, plan } = state.program;
    const [saved] = await query(
      "INSERT INTO fit3.program SELECT $1,$2,$3,coalesce(max(version),0)+1,$4 FROM fit3.program WHERE bot=$1 AND owner=$2 AND name=$3 RETURNING version",
      [name, plan],
    );
    return set(
      "Программа " +
        name +
        " v" +
        saved.version +
        " сохранена. Подходы не добавлены.",
    );
  }
  if (plan) {
    const [r] = await query(
      "SELECT * FROM fit3.program WHERE bot=$1 AND owner=$2 AND name=$3 AND ($4::int IS NULL OR version=$4) ORDER BY version DESC LIMIT 1",
      [plan[1], plan[2] || null],
    );
    return r
      ? "План " + r.name + " v" + r.version + " · " + r.plan
      : "Программа не найдена.";
  }
  const short =
    state.topic === "training" &&
    t.match(/^исправь последний на (\d+(?:\.\d+)?)(?: кг)?$/);

  const archive = t.match(/^тренировка #(\d{1,15})(?:[: ,]+(.+))?$/);
  if (archive) {
    t = archive[2] || "";
    if (
      t &&
      !/^(?:удали|убери|измени|исправь|поменяй) (?:последний |последнее )?(?:подход|кардио)(?: #\d+)?(?: на .+)?$/.test(
        t,
      )
    )
      return "Укажи подход или кардио для правки.";
  }
  if (t === "/training") return help;
  if (
    /^(?:съел|выпил|питание|рецепт|продукт|вес |запиши вес|мой вес|история веса|исправь вес)/.test(
      t,
    )
  )
    return;
  const start = t.match(
    /^(?:начинаем|начать|начни|начал[а]?|старт|новая) тренировк[ауы](?: (.*))?$/,
  );
  const finish =
    /^(?:тренировка (?:закончена|завершена|окончена)|(?:закончить|закончи|заверши|завершить|закончил[аи]?) тренировку)$/.test(
      t,
    );
  const resume =
    /^(?:продолжить|продолжим|возобновить|продолжи) тренировку$/.test(t);
  const current =
    /^(?:покажи )?(?:текущая тренировка|текущую тренировку|моя тренировка|итоги тренировки|тренировка сегодня)$/.test(
      t,
    );
  const move =
    exercise(t) ||
    (/^(бег|ходьба|кардио|велосипед|велотренажер|эллипс|дорожка)$/.test(
      t.split(" ").at(-1),
    ) && /истори|сравни|динамик/.test(t)
      ? { name: t.split(" ").at(-1) }
      : null);
  if (
    !archive &&
    /(?:^| )(?:гантели|гантель|гантелей)/.test(t) &&
    !move &&
    !/подход/.test(t)
  )
    return "Уточни упражнение и вес каждой гантели или их суммарный вес.";

  let compare = /что изменилось|сравни|сравнение|динамик/.test(t);
  let history = /истори|покажи|когда|сколько|результат|прогресс/.test(t);
  let best = /рекорд|личный максимум/.test(t);
  const shorthand =
    /^(?:еще )?\d+(?:\.\d+)?\s*(?:кг\s*)?(?:на|по|[хx×])\s*\d/.test(t);
  const trainingWord =
    /трениров|подход|размин|^рабоч|гантел|противовес|кардио|^бег |^ходьба |^велосипед |^дорожка |^эллипс |^велотренажер |^упражнение|^rpe|^rir|^самочувствие|^комментарий|^заметка/.test(
      t,
    );
  if (
    !short &&
    !/^(?:суперсет|конец суперсета|отдых)/.test(t) &&
    !archive &&
    !trainingWord &&
    !move &&
    !shorthand &&
    !best
  )
    return;
  if (
    /^(?:план|хочу|завтра|буду|собираюсь|надо|если|не |думаю)|(?:не делал|не сделал|запланир|по плану|планирую|завтра|на следующ|будет|пропустил)/.test(
      t,
    )
  )
    return set("План или пропуск. Выполненные подходы не добавлены.", {
      topic: "training",
    });
  if (
    !current &&
    !start &&
    !finish &&
    !resume &&
    !best &&
    !compare &&
    !history &&
    /трениров/.test(t) &&
    /\?|напомни|как прош/.test(t)
  ) {
    try {
      const intent = await ai(t, { topic: "training" });
      compare = intent === "training_compare";
      history = intent === "training_history";
      best = intent === "training_records";
    } catch {}
  }
  const reply = (s) => set(s, { topic: "training" });
  if (!current && (compare || history || best) && !start && !finish) {
    const rows = await query(sessionQuery + " ORDER BY started DESC,mid DESC");
    const region = t.match(/тренировк[а-я]+ (груди|ног|спины|плеч|рук)$/)?.[1];
    const matching = rows
      .filter((r) => !region || r.journal.title === region)
      .map((r) => ({
        ...r,
        journal: {
          ...r.journal,
          entries: r.journal.entries.filter(
            (e) => !move || e.name === move.name,
          ),
        },
      }))
      .filter((r) => r.journal.entries.length);
    if (best)
      return reply(
        "Рекорды без отмеченных разминок · максимальный внешний вес или повторы со своим весом\n" +
          (records(matching.flatMap((r) => r.journal.entries)) ||
            "Недостаточно данных."),
      );
    if (compare && matching.length < 2)
      return reply("Для сравнения нужны две тренировки с записями.");
    for (const r of matching.slice(0, compare ? 2 : 10)) {
      const notes = await query(
        "SELECT note FROM fit3.recovery WHERE bot=$1 AND owner=$2 AND day=$3 ORDER BY mid DESC LIMIT 3",
        [r.date],
      );
      r.recovery = notes.length
        ? "Восстановление: " + notes.map((x) => x.note).join("; ")
        : "Нет данных о восстановлении.";
    }
    if (!matching.length) return reply("История тренировок пока пуста.");
    return reply(
      (compare ? "Сравнение двух последних тренировок" : "История тренировок") +
        (move ? " · " + move.name : "") +
        "\n" +
        (compare
          ? comparison(
              matching[0].journal.entries,
              matching[1].journal.entries,
            ) + "\n"
          : "") +
        matching
          .slice(0, compare ? 2 : 10)
          .map((r) =>
            [
              r.date +
                " #" +
                r.mid +
                " " +
                r.journal.title +
                (r.finished ? "" : " (открыта)"),
              metrics(r.journal.entries),
              r.recovery,
              move ? list(r.journal.entries) : "",
            ]
              .filter(Boolean)
              .join("\n"),
          )
          .join("\n"),
    );
  }
  if (t.includes("?")) return reply("Ничего не записал. " + help);
  const [row] = archive
    ? await query(sessionQuery + " AND mid=$3 FOR UPDATE", [archive[1]])
    : await query(sessionQuery + " AND finished IS NULL FOR UPDATE");
  if (archive && !row) return reply("Нет такой тренировки.");
  if (archive && !t) return reply(summary(row));
  const previous = row && (row.journal.activeDay || row.date) !== today;
  if (start) {
    if (row && !t.startsWith("новая "))
      return reply(previous ? stale : "Тренировка уже идёт. " + summary(row));
    if (row)
      await query(
        "UPDATE fit3.training_session SET finished=$4 WHERE bot=$1 AND owner=$2 AND mid=$3",
        [row.mid, at],
      );
    const title = start[1] || "тренировка";
    await query(
      "INSERT INTO fit3.training_session(bot,owner,mid,started,local_day,journal) VALUES($1,$2,$3,$4,$5,$6)",
      [mid, at, today, { title, entries: [], notes: [], seq: 0 }],
    );
    return reply(
      (row ? "Предыдущая сессия закрыта. " : "") +
        "Начали · " +
        title +
        " · " +
        today +
        ". Что выполнил?",
    );
  }
  if (!row) return reply("Нет активной тренировки. " + help);
  if (current) return reply(summary(row));
  if (previous && !resume && !finish && !archive) return reply(stale);
  const j = row.journal;
  const save = async (msg, closed = false) => {
    await query(
      "UPDATE fit3.training_session SET journal=$4,finished=$5 WHERE bot=$1 AND owner=$2 AND mid=$3",
      [row.mid, j, closed ? at : row.finished],
    );
    return reply(msg);
  };
  if (resume) {
    j.activeDay = today;
    return save("Продолжаем. " + summary(row));
  }
  if (finish) {
    row.finished = at;
    return save(summary(row), true);
  }
  if (/^(?:самочувствие|комментарий|заметка)[: ]+./.test(t)) {
    j.notes.push(raw.trim());
    return save("Сохранено · " + raw.trim());
  }
  if (/^суперсет(?: |$)/.test(t) || t === "конец суперсета") {
    j.group =
      t === "конец суперсета" ? null : t.slice(9).trim() || String(j.seq + 1);
    return save(j.group ? "Суперсет " + j.group : "Суперсет закрыт");
  }
  const prev = j.entries.findLast((e) => e.kind === "set");
  if (short) {
    if (!prev?.kg || !(+short[1] > 0 && +short[1] <= 2000))
      return reply("Уточни нагрузку.");
    prev.kg = +short[1];
    return save("Исправлено · " + describe(prev) + " · " + metrics(j.entries));
  }
  const rest = t.match(/^отдых (\d+) (секунд[ыау]?|с|минут[ыау]?|мин)$/);
  if (rest && prev && +rest[1] > 0) {
    prev.rest = +rest[1] * (rest[2].startsWith("м") ? 60 : 1);
    return save(describe(prev));
  }
  const edit = /^(исправь|измени|поменяй|удали|убери) /.test(t);
  const change = edit && /подход|кардио/.test(t);
  if (edit && !change) return;
  const target = t.match(/#(\d+)/);
  const last = target
    ? j.entries.find((e) => e.id === +target[1])
    : j.entries.findLast(
        (e) => e.kind === (t.includes("кардио") ? "cardio" : "set"),
      );
  if (change) {
    if (!last || (last.kind === "cardio") !== t.includes("кардио"))
      return reply("Такой записи нет.");
    if (
      /^(удали|убери) (?:последний |последнее )?(?:подход|кардио)(?: #\d+)?$/.test(
        t,
      )
    ) {
      j.entries = j.entries.filter((e) => e.id !== last.id);
      j.focus = j.entries.at(-1)?.kind === "set" ? j.entries.at(-1).name : null;
      return save("Удалено · " + describe(last) + "\n" + metrics(j.entries));
    }
    const replacement = t.match(
      /^(?:исправь|измени|поменяй) (?:последний |последнее )?(?:подход|кардио)(?: #\d+)? на (.+)$/,
    )?.[1];
    if (!replacement)
      return reply("Пример: «Исправь последний подход на 85 на 5».");
    const changed =
      last.kind === "cardio"
        ? [cardio(last.name + " " + replacement)]
        : strength(replacement, last.name, last.mode);
    if (changed?.length !== 1 || !changed[0])
      return reply(
        "Нужны данные одного подхода или длительность кардио. Ничего не менял.",
      );
    if (last.kind === "cardio") delete last.km;
    if (last.kind === "set") changed[0].warm = changed[0].warm ?? last.warm;
    Object.assign(last, changed[0]);
    return save("Исправлено · " + describe(last) + "\n" + metrics(j.entries));
  }
  if (/^(последний подход|rpe|rir|подход #)/.test(t)) {
    const score = effort(t);
    if (
      !last ||
      last.kind !== "set" ||
      !score ||
      (!Object.keys(score).length && !/тяжел|легк|размин|рабоч/.test(t))
    )
      return reply("Уточни подход и оценку RPE или RIR.");
    Object.assign(last, score);
    if (/тяжел|легк/.test(t))
      last.note = t
        .replace(/^(последний подход|подход #\d+)\s*/, "")
        .replace(/[, ]*(rpe|rir)\s*[:=]?\s*\d+(?:\.\d+)?/g, "")
        .trim();
    if (/размин|рабоч/.test(t)) last.warm = /размин/.test(t);
    return save("Обновил #" + last.id + " · " + describe(last));
  }
  const text = t.replace(/^(теперь|дальше|сделал[а]?|еще) /, "");
  const aerobic = cardio(text);
  if (shorthand && state.topic && state.topic !== "training")
    return reply(
      "После смены темы назови упражнение заново. Подход не записан.",
    );
  const name = move?.name || j.focus;
  const value = (move ? text.replace(move.raw, "") : text).trim();
  if (move && !value) {
    j.focus = name;
    return save("Упражнение · " + name + ". Подходы пока не добавлены.");
  }
  if (!aerobic && !name) return reply("Укажи упражнение. Подход не записан.");
  const rows = aerobic
    ? [aerobic]
    : strength(
        value,
        name,
        move ? undefined : j.entries.findLast((e) => e.name === name)?.mode,
      );
  if (!rows)
    return reply(
      /гантел/.test(name)
        ? "Уточни вес: «жим гантелей по 24 кг, 3 по 10» или «жим гантелей суммарно 48 кг, 3 по 10»."
        : "Не записал. Уточни нагрузку и повторы, например «Жим лёжа 60 на 8».",
    );
  j.focus = aerobic ? null : name;
  for (const e of rows)
    j.entries.push({
      ...e,
      group: e.kind === "set" ? j.group : null,
      id: ++j.seq,
      source: String(mid),
      at: at.toISOString(),
    });
  return save(
    "Записано · " +
      (rows.length > 1 ? "Подходов: " + rows.length + " · " : "") +
      describe(rows[0]) +
      "\n" +
      metrics(j.entries),
  );
}
