// Topic summaries describe what was discussed, never new facts about the owner.
const interests = [
  [/белк|белок|протеин/, "источники и цель белка"],
  [/утом|устал|восстанов|высп|сон|сна/, "сон и восстановление"],
  [/завтрак|ужин|обед|перекус/, "варианты приёмов пищи"],
  [/сравн|динамик|прогрес|изменил/, "сравнение результатов"],
  [/техник|хват|амплитуд/, "техника"],
  [/нагруз|объем|rpe|rir/, "управление нагрузкой"],
  [/график|недел|расписан/, "распределение по дням"],
  [/вес|массу|похуд/, "динамика массы"],
  [/меню|рецепт|готовить/, "составление меню"],
];
export function thread(old, now, state, t, topic) {
  const notes = Object.fromEntries(
    Object.entries(old.notes || {}).filter(
      ([, n]) => now >= n.time && now - n.time < 30 * 86400000,
    ),
  );
  const current =
    now >= old.time &&
    now - old.time < 30 * 86400000 &&
    !(state.time > old.time);
  const selected = topic || (/верн|снова|прежн/.test(t) ? old.previous : null);
  const resume = selected && notes[selected];
  const prev =
    current && selected === old.topic
      ? old
      : resume
        ? { ...resume, topic: selected }
        : current
          ? old
          : {};
  const recent =
    current && now - old.time < 3600000 && prev.topic === old.topic;
  return {
    notes,
    prev: {
      ...prev,
      history: recent ? old.history : [],
      end: recent ? prev.end : null,
    },
    recent,
  };
}
export function digest(before, t, time, days, focus, answer) {
  const themes = [
    ...new Set([
      ...interests.filter(([r]) => r.test(t)).map(([, s]) => s),
      ...(before?.themes || []),
    ]),
  ].slice(0, 4);
  return {
    time,
    days,
    focus,
    themes,
    request: t.replace(/\s+/g, " ").slice(0, 110),
    suggestion: answer?.slice(0, 145),
  };
}
export function safeAdvice(a, b, profile) {
  const s = a + " " + b;
  if (
    /\p{N}|(?:один|два|три|четыре|пять|десять|сто|несколько|пару)\s+(?:раз|минут|час|грамм|кг|подход|повтор|дн|ккал)|нет записей.*значит|ты пропустил|ты не (ел|спал|тренировался)|прогресс (?:замедлил|остановил)|теряется сила|плато|за час|стагнаци|замедлил|добавлении веса|гормональн|полчас|дополнительн[а-я ]*подход|увеличени[а-я ]*(веса|нагрузк)|добавь .*подход|восстанавливаешься|снижение энергии|игнорируй боль|терпи боль|болеутол|обезбол|препарат|(?<![а-я])лечи|ограничь калории|откажись от еды|сократи рацион|увеличивай нагрузку|гарантирую|у тебя (?:дефицит|болезнь|травма)|я (?:сохранил|обновил|изменил)/iu.test(
      s,
    )
  )
    return false;
  if (
    /без молоч|не ем молоч/.test(profile.питание || "") &&
    /молоч|молок|творог|йогурт|кефир|сыр(?!оед)/i.test(
      s.replace(/без молочн[а-я]+(?: продуктов)?/gi, ""),
    )
  )
    return false;
  return !Object.keys(profile).some((key) =>
    s
      .split(/[.!]/)
      .some((line) => line.includes("?") && line.toLowerCase().includes(key)),
  );
}

// Short answers keep a single relevant, computed line instead of repeating the diary.
export function present(facts, detail, topic, question) {
  if (!facts || detail !== "коротко") return facts;
  if (topic === "training")
    return (
      facts
        .split("\n")
        .filter((x) => /^Сессий|Внешняя нагрузка|Нет пары/.test(x))
        .slice(0, 2)
        .join("\n") || facts
    );
  const preferred =
    topic === "food" && /бел/.test(question)
      ? /Белок/
      : topic === "food"
        ? /Оценка|Питание:/
        : topic === "recovery"
          ? /Восстановление/
          : /Вес|замеров/;
  return (
    facts.split("\n").find((x) => preferred.test(x)) ||
    facts.split("\n")[1] ||
    facts
  );
}
export function grounded(idea, next, facts) {
  const signal = qualitative(facts);
  const decreased = signal.includes("тяжесть — снижение");
  if (
    decreased &&
    /снижени[ея] энергии|усталост|стагнаци|замедлил|в начале недели|потер[ия] силы|падени[ея] силы/.test(
      idea,
    )
  ) {
    idea =
      (signal.includes("рост веса снаряда")
        ? "За период вес при равных повторах вырос. "
        : "") +
      "В последних сопоставимых подходах при том же весе и числе повторов RPE снизился. По этому сравнению нельзя определить причину.";
  }
  const cleanup = (s) =>
    s
      .replace(/в вторник/g, "во вторник")
      .replace(/В вторник/g, "Во вторник")
      .replace(/; ([а-яё])/g, (_, ch) => ". " + ch.toUpperCase());
  return [cleanup(idea), cleanup(next)];
}
export function localStep(topic, profile, facts) {
  const detail = qualitative(facts);
  const progress = detail.includes("рост веса снаряда");
  const easier = detail.includes("тяжесть — снижение");
  const protein = detail.includes("белок ниже цели");
  const options = {
    training:
      (progress ? "При равном числе повторов рабочий вес вырос. " : "") +
      (easier
        ? "Последний подход с той же нагрузкой ощущался легче. Это хороший повод проверить, повторится ли результат при той же технике."
        : "Сопоставь один и тот же вариант упражнения при равных повторах и сравни ощущения в конце подхода.") +
      (profile.график
        ? " Сравни записи в дни по графику («" + profile.график + "»)."
        : ""),

    recovery:
      "Сопоставь сон с утренней усталостью в те же дни. Длительность сна сама по себе не показывает, насколько ты восстановился.",
    food:
      (protein ? "По внесённым продуктам белка меньше цели. " : "") +
      "Сначала проверь полноту записей за день. Разница с целью показывает только учтённое в дневнике." +
      (/без молоч/.test(profile.питание || "")
        ? " Для простого блюда без молочных продуктов можно рассмотреть рис с фасолью."
        : ""),
    weight:
      "Сравнивай утренние замеры в одинаковых условиях. Отдельное колебание ещё не показывает устойчивую тенденцию.",
    all: "Для сравнения выбери дни с записями во всех нужных дневниках. Пробелы не означают, что в эти дни ничего не происходило.",
  };
  return [options[topic], "Совет AI недоступен. Дневники доступны."]
    .filter(Boolean)
    .join("\n");
}

// Keep exact values in the deterministic reply. Give Groq only verified directions.
export function qualitative(facts) {
  const signal = (x) => (x > 0 ? "рост" : x < 0 ? "снижение" : "без изменения");
  const out = [];
  for (const line of facts.split("\n")) {
    const diff = line.match(/изменение (-?[\d.]+) кг/);
    const protein = line.match(/разница (-?[\d.]+) г/);
    if (diff)
      out.push(
        "Масса тела, от первого замера к последнему: " + signal(+diff[1]),
      );
    if (protein)
      out.push(
        "По записанным приёмам средний белок " +
          (+protein[1] < 0
            ? "ниже цели"
            : +protein[1] > 0
              ? "выше цели"
              : "на уровне цели") +
          ". Полнота неизвестна, нельзя утверждать дефицит.",
      );
    for (const x of line.matchAll(/([а-яё ]+) × \d+ · ([\d.]+) → ([\d.]+) кг/g))
      out.push(
        x[1] +
          ": при одинаковых повторах от первого к последнему " +
          signal(+x[3] - x[2]) +
          " веса снаряда",
      );
    if (
      /Недостаточно|недостаточно|нет данных|не задан|невозможно|оценить нельзя|Нет пары|Границы|За те же дни|Полнота/.test(
        line,
      )
    )
      out.push(line.replace(/\d+/g, "…"));
    if (/Питание:/.test(line))
      out.push(
        /^Питание: 0 /.test(line)
          ? "Нет записей питания"
          : "Есть записи питания, возможны пробелы",
      );
    if (/ · (?:[\d.]+ г|[\d.]+ мл)/.test(line) && !line.includes("ккал"))
      out.push(line.replace(/[\d.]+ (г|мл)/g, "порция"));
  }
  const sleep = [...facts.matchAll(/сон (\d+) мин/g)].map((m) => +m[1]);
  if (sleep.length)
    out.push(
      "Сон отмечен" +
        (new Set(sleep).size > 1 ? ", длительность различалась" : "") +
        ". По сну нельзя оценить степень восстановления.",
    );
  const efforts = [
    ...facts.matchAll(/([а-яё ]+) · ([\d.]+ кг × \d+) · RPE ([\d.]+)/g),
  ];
  const [a, b] = efforts.slice(-2);
  if (
    a &&
    b &&
    a[1].trim() === b[1].trim() &&
    a[2] === b[2] &&
    !facts.includes("За те же дни")
  )
    out.push(
      a[1] +
        ": в последних показанных подходах вес и повторы совпадают, субъективная тяжесть — " +
        signal(+b[3] - a[3]),
    );
  return out.join("\n");
}
