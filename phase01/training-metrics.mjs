const exercises = [
  ["жим гантелей", /жим[аеу]? гантел(?:ей|ями|и)(?: лежа)?/],
  ["жим лёжа", /жим[аеу]? (?:штанги )?лежа/],
  ["жим ногами", /жим[аеу]? ногами/],
  ["жим стоя", /жим[аеу]? (?:штанги )?стоя|армейский жим/],
  ["становая тяга", /станов(?:ая|ую|ой) тяг[ауи]|станова[яу]|становую/],
  ["присед", /присед(?:ания|аний|а|ы)?(?: со штангой)?/],
  ["подтягивания", /подтягивани[яй]|подтянулся/],
  ["брусья", /брусья|брусьях/],
  ["отжимания", /отжимани[яй]|отжался/],
  ["тяга верхнего блока", /тяг[ауи] верхнего блока/],
  ["тяга в наклоне", /тяг[ауи] (?:штанги )?в наклоне/],
  ["сгибания на бицепс", /сгибания на бицепс/],
  ["жим", /жим[аеу]?/],
];
export function exercise(text) {
  for (const [name, re] of exercises) {
    const match = text.match(
      new RegExp("(?<![а-я])(?:" + re.source + ")(?![а-я])"),
    );
    if (match) return { name, raw: match[0] };
  }
  const custom = text.match(/упражнение[: ]+([а-яa-z -]{2,60})(?=\d|:|$)/);
  if (custom) return { name: custom[1].trim(), raw: custom[0] };
}
export function effort(text) {
  const result = {};
  for (const k of ["rpe", "rir"]) {
    const found = [
      ...text.matchAll(new RegExp(k + "\\s*[:=]?\\s*(\\d+(?:\\.\\d+)?)", "g")),
    ];
    if (
      text.includes(k) &&
      (found.length !== 1 ||
        +found[0][1] > 10 ||
        +found[0][1] < (k === "rpe" ? 1 : 0))
    )
      return null;
    if (found.length) result[k] = +found[0][1];
  }
  return result;
}
const counts = { один: 1, два: 2, три: 3, четыре: 4, пять: 5 };
export function strength(input, name, prior) {
  const rating = effort(input);
  if (!rating) return;
  const warm = /размин/.test(input) ? true : /рабоч/.test(input) ? false : null;
  let t = input
    .replace(/(?:rpe|rir)\s*[:=]?\s*\d+(?:\.\d+)?/g, "")
    .replace(/(?:разминочн[а-я]*|разминка|рабочи[а-я]*)(?: подход[а-я]*)?/g, "")
    .replace(/[,;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const many = t.match(
    /(?:^| )(один|два|три|четыре|пять|\d+) подход(?:а|ов)?(?: |$)/,
  );
  let n = many ? (counts[many[1]] ?? Number(many[1])) : 1;
  if (many) {
    t = t.replace(many[0], " ").trim();
    if (/^по \d+ по [\d.]+ кг$/.test(t)) {
      t = n + " " + t;
      n = 1;
    }
  }
  t = t
    .replace(/(?:^| )подход /, " ")
    .replace(/(?:повторов|повторений|повтора|раза|раз)$/, "")
    .trim();
  const per = /^по \d|кажд|на руку|\d+ по \d+ по \d/.test(t);
  const pair = /гантел/.test(name);
  const total = /суммарно|всего|общий вес/.test(t);
  const assist = /противовес|гравитрон/.test(t);
  const own = /своим весом|собственным весом|без веса|свой вес/.test(t);
  if ((total && per) || (assist && own) || (pair && (assist || own))) return;
  t = t
    .replace(
      /(?:с )?противовес(?:ом)?|(?:в )?гравитроне?|(?:со? )?(?:своим весом|собственным весом|без веса|свой вес)|суммарно|всего|общий вес|(?:на )?кажд[а-я]*|на руку/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
  let kg, reps;
  const body =
    own ||
    (!assist &&
      /^(подтягивания|отжимания|брусья)$/.test(name) &&
      !t.includes("кг") &&
      !/ на /.test(t));
  if (many && body && /^по \d+$/.test(t)) t = t.slice(3);
  const multiplier = t.match(
    /^(\d+)\s*(?:по|[хx×])\s*(\d+)(?: (?:по|с) (\d+(?:\.\d+)?)\s*кг)?$/,
  );
  const weight = t.match(
    /^(?:по )?(\d+(?:\.\d+)?)\s*(?:кг)?\s*(?:на|[хx×]|по)\s*(\d+)$/,
  );
  const compact = t.match(
    /^(?:по )?(\d+(?:\.\d+)?)\s*кг\s*(\d+)\s*(?:по|[хx×])\s*(\d+)$/,
  );
  if (compact) {
    if (many) return;
    kg = +compact[1];
    n = +compact[2];
    reps = +compact[3];
  } else if (multiplier) {
    if (many && n !== 1) return;
    n = +multiplier[1];
    reps = +multiplier[2];
    if (multiplier[3]) kg = +multiplier[3];
  } else if (weight) {
    kg = +weight[1];
    reps = +weight[2];
  } else if (/^\d+$/.test(t) && body) reps = +t;
  else return;
  if (
    !(n >= 1 && n <= 50 && reps >= 1 && reps <= 1000) ||
    (kg !== undefined && !(kg > 0 && kg <= 2000))
  )
    return;
  if ((assist && kg === undefined) || (body && kg !== undefined)) return;
  if (
    pair &&
    kg !== undefined &&
    !per &&
    !total &&
    !["each", "total"].includes(prior)
  )
    return;
  if (kg === undefined && !body) return;
  if (/^(подтягивания|отжимания|брусья)$/.test(name) && !assist && !body)
    return;
  const mode = body
    ? "body"
    : assist
      ? "assist"
      : pair
        ? per
          ? "each"
          : total
            ? "total"
            : prior
        : "total";
  return Array.from({ length: n }, () => ({
    name,
    kind: "set",
    mode,
    kg,
    reps,
    warm,
    ...rating,
  }));
}
export function cardio(t) {
  const m = t.match(
    /^(кардио|бег|велосипед|ходьба|эллипс|велотренажер|дорожка)\s*:?\s*(\d+(?:\.\d+)?)\s*(минут[ыау]?|мин|часа?|часов|ч)(?:[, ]+([\d.]+)\s*км)?$/,
  );
  if (!m) return;
  const minutes = +m[2] * (m[3].startsWith("ч") ? 60 : 1);
  if (
    minutes > 0 &&
    minutes <= 1440 &&
    (!m[4] || (+m[4] > 0 && Number.isFinite(+m[4])))
  )
    return {
      name: m[1],
      kind: "cardio",
      minutes,
      km: m[4] ? +m[4] : undefined,
    };
}
const load = (e) =>
  e.mode === "each" ? 2 * e.kg : e.mode === "total" ? e.kg : null;
const fmt = (x) => String(+x.toFixed(3)).replace(".", ",");
export function describe(e) {
  const title = e.name + " · ";
  const stats = ["rpe", "rir"]
    .filter((k) => e[k] != null)
    .map((k) => " · " + k.toUpperCase() + " " + e[k])
    .join("");
  if (e.kind === "cardio")
    return (
      title + e.minutes + " мин" + (e.km ? " · " + e.km + " км" : "") + stats
    );
  const weight =
    e.mode === "body"
      ? "свой вес"
      : e.mode === "assist"
        ? "противовес " + e.kg + " кг"
        : e.mode === "each"
          ? "2 × " + e.kg + " кг"
          : e.kg + " кг";
  return (
    title +
    (e.warm ? "разминка · " : e.warm === false ? "рабочий · " : "") +
    weight +
    " × " +
    e.reps +
    stats +
    (e.group ? " · суперсет " + e.group : "") +
    (e.rest ? " · отдых " + e.rest + " с" : "") +
    (e.note ? " · " + e.note : "")
  );
}
function volumeOf(entries) {
  return entries.reduce((s, e) => s + load(e) * e.reps, 0);
}
export function comparison(latest, previous) {
  const sets = (entries) => entries.filter((e) => e.kind === "set");
  const a = sets(latest),
    b = sets(previous);
  const signed = (x) => (x > 0 ? "+" : "") + fmt(x);
  const duration = (entries) =>
    entries.reduce((s, e) => s + (e.minutes || 0), 0);
  const lines = [];
  if (a.length && b.length) {
    lines.push("Подходы: " + signed(a.length - b.length));
    if ([...a, ...b].every((e) => load(e) !== null))
      lines.push(
        "Изменение тоннажа: " + signed(volumeOf(a) - volumeOf(b)) + " кг",
      );
    else lines.push("Полный тоннаж несопоставим.");
  }
  if (duration(latest) && duration(previous))
    lines.push(
      "Изменение кардио: " +
        signed(duration(latest) - duration(previous)) +
        " мин",
    );
  return lines.join(" · ") || "Нет общих показателей.";
}
export function metrics(entries) {
  const sets = entries.filter((e) => e.kind === "set");
  const known = sets.filter((e) => load(e) !== null);
  const minutes = entries.reduce((s, e) => s + (e.minutes || 0), 0);
  const volume = volumeOf(known);
  return [
    "Подходов: " +
      sets.length +
      " (разминка: " +
      sets.filter((e) => e.warm).length +
      ")",
    known.length ? "Тоннаж: " + fmt(volume) + " кг" : null,
    sets.length > known.length
      ? "Без тоннажа: " +
        (sets.length - known.length) +
        " (свой вес или противовес)"
      : null,
    minutes ? "Кардио: " + fmt(minutes) + " мин" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function records(entries) {
  const best = new Map();
  for (const e of entries) {
    if (e.warm || e.kind !== "set" || e.mode === "assist") continue;
    const key = e.name + (e.mode === "body" ? " · свой вес" : " · внешний вес");
    const old = best.get(key);
    if (
      !old ||
      load(e) > load(old) ||
      (load(e) === load(old) && e.reps > old.reps)
    )
      best.set(key, e);
  }
  return [...best.values()].map(describe).join("\n");
}
