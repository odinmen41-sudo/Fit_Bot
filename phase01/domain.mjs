import { personal } from "./coach.mjs";
import { overview } from "./analytics.mjs";
import { recovery } from "./recovery.mjs";
import { training } from "./training.mjs";
import { nutrition } from "./nutrition.mjs";
const months =
  "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(
    " ",
  );
const calendar = new RegExp(
  "(?<![а-я0-9])(?:позавчера|вчера|сегодня|\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2} (?:" +
    months.join("|") +
    ")(?: \\d{4})?|\\d{1,2}[./]\\d{1,2}[./]\\d{4}|\\d{1,3} (?:день|дня|дней) назад)(?![а-я0-9])",
  "gu",
);
const kg = (n) => String(n / 1000).replace(".", ",") + " кг";
const iso = (d) => d.toISOString().slice(0, 10);
const shift = (date, days) => iso(new Date(Date.parse(date) + days * 86400000));
const ru = (date) => date.split("-").reverse().join(".");
const help =
  "Для записи напиши «Сегодня 82,5 кг». Спроси «Какой мой вес?» или «История за неделю». Для исправления — «Исправь последний вес на 82,3». «Список записей» покажет номера. Для отмены — /cancel. Дневник питания — /food. Тренировки — /training. Восстановление — /recovery. Голос — /voice. Сводка — /coach.";
const invalidDate =
  "Уточни дату измерения. Например, «Вес за 15 октября 2025 — 82,5 кг». Будущие даты записывать нельзя.";
const stale = "Запись уже изменилась. Уточни действие заново.";
const last = "ORDER BY measured DESC,mid DESC";
const normalize = (text) =>
  text
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[.!]+$/, "")
    .replace(
      /севодня|сегодняшний день|сегоня|седня|сегодняшний вес/g,
      "сегодня",
    )
    .replace(/вчира|вчра|вчеря/g, "вчера")
    .replace(/(?:неделю назад|семь дней назад)/g, "7 дней назад")
    .replace(/две недели назад/g, "14 дней назад")
    .replace(/два дня назад/g, "2 дня назад")
    .replace(/три дня назад/g, "3 дня назад")
    .replace(/исторю|истроию|исторрию/g, "историю")
    .replace(/динамику|динамку/g, "динамика")
    .replace(/взвесилса|взвеселся/g, "взвесился")
    .replace(/^(?:ой|слушай|кстати|ну|пожалуйста|давай)[, ]+/, "")
    .replace(
      /^(?:нет[, ]+)?(?:я )?(?:опечатался|перепутал|ошибочка|не так написал|поправка|ошибся)[, :—]+/,
      "ошибся ",
    )
    .replace(/^ошибся на самом деле /, "ошибся ")
    .replace(/^(?:поправь|исправь) (?:его|это|её|ее) на /, "ошибся ")
    .replace(/^(?:глянь|напомни|подскажи)[, ]+/, "")
    .replace(/^что (?:у нас |там )?по весу/, "какой вес")
    .replace(
      /^(?:хочу записать|запишем|отметь|закинь) (?:мой )?вес/,
      "запиши вес",
    )
    .replace(/^я на весах /, "на весах ")
    .replace(/запеши|запешы|запишы/g, "запиши")
    .replace(/(^| )в[эе]сс?(?= |:|$)/g, "$1вес")
    .replace(/килограмм(?:а|ов)?|кило(?![а-я])/g, "кг")
    .replace(/грамм(?:а|ов)?/g, "г");

function parseDay(raw, today) {
  const relative = { сегодня: 0, вчера: 1, позавчера: 2 };
  if (raw in relative) return shift(today, -relative[raw]);
  if (raw.endsWith("назад")) return shift(today, -parseInt(raw));
  let day, month, year;
  if (raw.includes("-")) [year, month, day] = raw.split("-").map(Number);
  else if (raw.includes(" ")) {
    const parts = raw.split(" ");
    day = +parts[0];
    month = months.indexOf(parts[1]) + 1;
    year = +parts[2];
    if (!parts[2]) {
      year = +today.slice(0, 4);
      if (month * 100 + day > +today.slice(5).replace("-", "")) year--;
    }
  } else [day, month, year] = raw.split(/[./]/).map(Number);
  if (year < 1900 || year > 9999 || !month || !day) return null;
  const result = iso(new Date(Date.UTC(year, month - 1, day)));
  if (
    +result.slice(5, 7) !== month ||
    +result.slice(-2) !== day ||
    result > today
  )
    return null;
  return result;
}

function valueOf(text) {
  const matches = [...text.matchAll(/\d+(?:[.,]\d+)?/g)];
  if (!matches.length) return null;
  let grams,
    unit = "kg";
  if (/[-−+]\s*\d/.test(text)) return null;
  const mixed = text.match(/(?<![\d.,])(\d{2,3}) *кг *(\d{1,3}) *г(?![а-я])/);
  if (mixed && matches.length === 2) {
    grams = +mixed[1] * 1000 + +mixed[2];
    unit = "kg+g";
  } else if (matches.length === 1) {
    const raw = matches[0][0];
    if (/\d *г(?![а-я])/.test(text)) {
      if (!/^\d{5,6}$/.test(raw)) return null;
      grams = +raw;
      unit = "g";
    } else {
      if (!/^\d{2,3}([.,]\d{1,3})?$/.test(raw)) return null;
      grams = Math.round(Number(raw.replace(",", ".")) * 1000);
    }
  }
  return grams >= 20000 && grams <= 400000 ? { grams, unit } : null;
}

const readCue =
  /истори|измерени[яйе]|последни[ейх]|динамик|средн|максим|миним|измен|разниц|похудел|прибавил|набрал|^покажи|^выведи|^како|^когда|^сколько|^что было|^а сколько|^есть ли|^\/(?:history|weight)|^вес\?|^список записей|^мой вес\?|^статистик/;
const block =
  /цел[ьи]|хочу|план|завтра|жим|штанг|тяга|присед|мечта|фунт|lb|съел|съела|купил|мяса|продукт|раньше|если|представ|буду|должен|должна|не запис|записывать пока не|не надо|не нужно|хотел|похудею|набрать|сбросить|худеть|возможно|наверное|тренир/;
const editCue =
  /^(?:исправ|измени(?!л)|поправ|замени|перенеси|скорректируй|это было|там должно быть|(?:я )?ошиб(?:ся|лась)|удали|убери|верни|восстанови|отмени последнее|^откати)/;
const prefix =
  /^(?:(?:запиши|записать|внеси|зафиксируй|добавь|я|мой|вес|тела|вешу|весил[а]?|взвесил(?:ся|ась)|взвешивался|утром|вечером|с утра|было|был|составляет|легче|тяжелее|за|на|пожалуйста|кг) |[,:—–] *)*$/;
function directReading(t, waiting, dated) {
  if (!waiting && !dated && !/вес|вешу|кг|\d *г$|с утра|зафиксируй/.test(t))
    return false;
  const stripped = t
    .replace(/\d+ *кг *\d+ *г|\d+(?:[.,]\d+)? *(?:кг|г)?/, " ")
    .replace(/[,:—–]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return !stripped || prefix.test(stripped + " ");
}

function windowOf(t, dates, today) {
  if (dates.length) return [dates[0], dates.at(-1)];
  if (/этом месяце|этот месяц|начала месяца/.test(t))
    return [today.slice(0, 8) + "01", today];
  const n = t.match(/за (?:последние )?(\d{1,4}) (?:день|дня|дней)/);
  const days = n
    ? Number(n[1])
    : /недел/.test(t)
      ? 7
      : /месяц/.test(t)
        ? 30
        : /за день/.test(t)
          ? 1
          : null;
  return [days === null ? "1900-01-01" : shift(today, 1 - days), today];
}

async function history(ctx, t, dates) {
  const { query, today, tz, at } = ctx;
  const [start, end] = windowOf(t, dates, today);
  if (start > end) return invalidDate;
  const where = `FROM fit3.measurements WHERE bot=$1 AND owner=$2 AND NOT deleted
    AND measured >= ($3::date::timestamp AT TIME ZONE $5)
    AND measured < (($4::date+1)::timestamp AT TIME ZONE $5)
    AND measured <= $6`;
  const args = [start, end, tz, at];
  const span =
    start === "1900-01-01"
      ? "за всё время"
      : start === end
        ? "за " + ru(start)
        : "с " + ru(start) + " по " + ru(end);
  if (
    /средн|максим|миним|измен|динамик|разниц|похудел|набрал|прибавил|статистик/.test(
      t,
    )
  ) {
    const [stats] = await query(
      `SELECT count(*)::int AS n,min(grams) AS low,max(grams) AS high,
      round(avg(grams))::int AS mean ${where}`,
      args,
    );
    if (!stats.n) return "Измерений " + span + " пока нет.";
    const basic =
      "Средний вес " +
      kg(stats.mean) +
      ", минимум " +
      kg(stats.low) +
      ", максимум " +
      kg(stats.high) +
      ".";
    const report = /статистик|динамик/.test(t);
    if (!report && /средн|максим|миним/.test(t))
      return "По всем замерам " + span + ". " + basic;
    if (stats.n < 2)
      return (
        "Для сравнения " +
        span +
        " нужно хотя бы два измерения. Есть одно — " +
        kg(stats.low) +
        "."
      );
    const [ends] = await query(
      `SELECT (SELECT grams ${where} ORDER BY measured,mid LIMIT 1) AS a,
      (SELECT grams ${where} ${last} LIMIT 1) AS b`,
      args,
    );
    const delta = ends.b - ends.a;
    return (
      "От первого до последнего замера " +
      span +
      " (" +
      kg(ends.a) +
      " → " +
      kg(ends.b) +
      ") " +
      (delta
        ? "изменение " + (delta > 0 ? "+" : "") + kg(delta) + "."
        : "вес не изменился.") +
      (report ? " " + basic : "")
    );
  }
  const numbers = { два: 2, три: 3, четыре: 4, пять: 5, десять: 10 };
  const quantity = t.match(
    /последни[ех]+ (\d{1,3}|два|три|четыре|пять|десять)/,
  )?.[1];
  const list =
    /^\/history|истор|измерени[яй]|список|последние|за неделю|за месяц|запис[ие]/.test(
      t,
    ) || dates.length;
  const limit = quantity
    ? Math.max(1, Math.min(50, numbers[quantity] || Number(quantity)))
    : list
      ? 20
      : 1;
  const page =
    Math.min(99999, Number(t.match(/страниц[аеу] (\d{1,5})/)?.[1] || 1)) || 1;
  const items = await query(
    `SELECT mid,grams,time_known,
    to_char(measured AT TIME ZONE $5,'DD.MM.YYYY') AS day,
    to_char(measured AT TIME ZONE $5,'HH24:MI') AS clock
    ${where} ${last} LIMIT $7 OFFSET $8`,
    [...args, limit + 1, (page - 1) * limit],
  );
  if (!items.length) return "Измерений " + span + " пока нет.";
  const showId = /список|номер/.test(t);
  const lines = items
    .slice(0, limit)
    .map(
      (r) =>
        (showId ? "№" + r.mid + " " : "") +
        r.day +
        (r.time_known ? " " + r.clock : "") +
        " — " +
        kg(r.grams),
    );
  if (items.length > limit && list && !quantity)
    lines.push(
      "Есть ещё. Повтори запрос со словами «страница " + (page + 1) + "».",
    );
  return lines.join("\n");
}

async function save(ctx, p) {
  const { query, mid, set } = ctx;
  let row;
  if (p.kind === "create") {
    [row] = await query(
      `INSERT INTO fit3.measurements(bot,owner,mid,original_mid,grams,unit,measured,time_known)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING mid,version`,
      [mid, p.original, p.grams, p.unit, p.measured, p.time_known],
    );
  } else {
    [row] = await query(
      `UPDATE fit3.measurements SET grams=$5,unit=$6,measured=$7,time_known=$8,
      version=version+1, deleted=$9 WHERE bot=$1 AND owner=$2 AND mid=$3 AND version=$4 RETURNING mid,version`,
      [p.mid, p.version, p.grams, p.unit, p.measured, p.time_known, p.deleted],
    );
    if (!row) return set(stale);
  }
  const [record] = await query(
    `INSERT INTO fit3.versions(bot,owner,mid,version,event_mid,kind,measured,grams,unit,deleted,time_known)
    SELECT bot,owner,mid,version,$4,$5,measured,grams,unit,deleted,time_known FROM fit3.measurements
    WHERE bot=$1 AND owner=$2 AND mid=$3 RETURNING *`,
    [row.mid, mid, p.kind],
  );
  const action = {
    create: "Записал вес",
    edit: "Исправил запись",
    delete: "Удалил запись",
    restore: "Восстановил запись",
    undo:
      "Отменил последнее действие. " +
      (record.deleted ? "Удалил запись" : "Вернул вес"),
  }[p.kind];
  return set(
    action + " за " + ctx.label(record) + ".",
    record.deleted ? {} : { focus: record.mid },
  );
}
const fields = "mid,version,grams,measured,time_known,deleted,unit";
async function modify(ctx, t, dates, value, id) {
  const { query, state, set, label, stamp } = ctx;
  const kind = /^удали|^убери/.test(t)
    ? "delete"
    : /^верни|^восстанови/.test(t)
      ? "restore"
      : /^отмени|^откати/.test(t)
        ? "undo"
        : "edit";
  let target, proposed;
  if (kind === "undo") {
    [target] = await query(
      `SELECT ${fields} FROM fit3.versions WHERE bot=$1 AND owner=$2 ORDER BY seq DESC LIMIT 1`,
    );
    if (!target) return set("Пока нечего отменять.");
    [proposed] = await query(
      `SELECT measured,time_known,grams,unit,deleted FROM fit3.versions
      WHERE bot=$1 AND owner=$2 AND mid=$3 AND version=$4`,
      [target.mid, target.version - 1],
    );
    proposed ??= { deleted: true };
  } else {
    const dateMove = /это было|перенеси|дат[ауые]|это за/.test(t);
    const sourceDay = dateMove
      ? dates.length > 1 && !/это было/.test(t)
        ? dates[0]
        : null
      : dates[0];
    const destination = dateMove
      ? /это было/.test(t)
        ? dates[0]
        : dates.at(-1)
      : null;
    const focus =
      /ошиб|там должно|это было/.test(t) && !sourceDay ? state.focus : null;
    const selected = id ?? focus;
    const records = await query(
      `SELECT ${fields} FROM fit3.measurements
      WHERE bot=$1 AND owner=$2 AND deleted=$3 AND ($4::bigint IS NULL OR mid=$4)
      AND ($5::date IS NULL OR (measured AT TIME ZONE $6)::date=$5)
      ${last} LIMIT 8`,
      [kind === "restore", selected || null, sourceDay || null, ctx.tz],
    );
    if (!records.length) return set("Подходящей записи нет.");
    if (records.length > 1 && !selected && !/последн/.test(t)) {
      return set(
        "Какую запись выбрать? Повтори действие с номером, например «Исправь №" +
          records[0].mid +
          " на 82,5»." +
          "\n" +
          records.map((r) => "№" + r.mid + " " + label(r)).join("\n"),
      );
    }
    target = records[0];
    if (kind === "edit") {
      if (!value && !destination) {
        if (/\d/.test(t) || dateMove)
          return set("Уточни новое значение или дату.");
        return set("Какой вес указать вместо " + label(target) + "?", {
          edit: target,
        });
      }
      proposed = { ...value };
      if (destination) {
        const measured = await stamp(
          destination,
          target.time_known ? ctx.clock(target.measured) : null,
        );
        if (!measured) return set(invalidDate);
        proposed.measured = measured;
      }
    } else proposed = { deleted: kind === "delete" };
  }
  const pending = { ...target, ...proposed, kind };
  const action = {
    edit: "Исправить",
    delete: "Удалить",
    restore: "Восстановить",
    undo: "Отменить последнее действие для",
  }[kind];
  return set(
    action +
      " запись №" +
      target.mid +
      " (" +
      label(target) +
      ")" +
      (kind === "edit" || kind === "undo"
        ? " → " + (pending.deleted ? "удалить" : label(pending))
        : "") +
      "? Да или нет?",
    { pending },
  );
}

async function route(ctx, raw, ai) {
  const { query, at, mid, state, today, set, keep, stamp, label } = ctx;
  let t = normalize(raw);
  if (t === "/start" || t === "/help") return set(help);
  if (t === "/status")
    return set(
      "База на связи. " +
        (state.pending
          ? "Жду подтверждения."
          : state.ask || state.edit
            ? "Жду значение веса."
            : "Готов записать вес."),
      state,
    );
  if (
    /^(нет|нет,? оставь как было|отмена|отмени|\/cancel|оставь как было|не надо)$/.test(
      t,
    )
  )
    return set("Отменил. Новых записей нет.");
  if (/^(да|подтверждаю|да,? верно)$/.test(t)) {
    if (!state.pending) return set("Сейчас нечего подтверждать.");
    const [prompt] = await query(
      "SELECT sent FROM fit3.inbox WHERE bot=$1 AND owner=$2 AND mid=$3",
      [state.promptMid],
    );
    if (!prompt?.sent)
      return set("Не могу подтвердить доставку вопроса. Повтори действие.");
    return save(ctx, state.pending);
  }
  if (!t || t.length > 1200) return set("Пришли одну короткую фразу про вес.");
  if (/^(?:привет|доброе утро|добрый день|здравствуй|приветик)[!?.]*$/.test(t))
    return set(
      "Привет! Могу записать вес или показать, как он менялся. Что хочешь узнать?",
      { topic: null },
    );
  if (/^(?:спасибо|благодарю|понятно|ясно)$/.test(t))
    return set("Пожалуйста!", { topic: null });
  if (
    /^(?:поговорим о другом|смени тему|другая тема|забудь|неважно|проехали)/.test(
      t,
    )
  )
    return set("Хорошо, незавершённое действие отменено.", { topic: null });
  if (/\d+[.,]?\d* *(?:или|либо|–|—|-) *\d+/.test(t.replace(calendar, " ")))
    return set("Какое одно точное значение показали весы?", { topic: null });
  if (/погод|курс валют|футбол|фильм|новости|какое время/.test(t))
    return set("Сейчас я веду дневник веса. Запись не меняю.", { topic: null });
  if (block.test(t))
    return set(
      "Вес не записываю. Для замера укажи фактическое показание весов.",
      { topic: null },
    );
  const id = t.match(/[№#] *(\d+)/)?.[1];
  if (id && (!Number.isSafeInteger(+id) || +id < 1))
    return set("Уточни номер записи.");
  if (id) t = t.replace(/[№#] *\d+/, "");
  if (/истори[яю] (?:измен|правок)/.test(t)) {
    const versions = await query(
      `SELECT mid,version,grams,measured,deleted,time_known FROM fit3.versions
      WHERE bot=$1 AND owner=$2 AND ($3::bigint IS NULL OR mid=$3) ORDER BY seq DESC LIMIT 20`,
      [id || null],
    );
    return keep(
      versions
        .map(
          (r) =>
            "№" +
            r.mid +
            ", версия " +
            r.version +
            " — " +
            label(r) +
            (r.deleted ? " (удалена)" : ""),
        )
        .join("\n") || "Изменений пока нет.",
    );
  }
  // A shorthand calendar date after "за" is not a decimal body weight.
  if (/за +\d{1,2}[./]\d{1,2}(?= |$|\?)/.test(t)) return invalidDate;
  if (id && !editCue.test(t)) return set("Уточни действие с этой записью.");
  const dates = [...t.matchAll(calendar)].map((m) => parseDay(m[0], today));
  if (dates.length > 2 || dates.some((d) => !d)) return set(invalidDate);
  const time = t.match(/(?:^| )(?:в )?(\d{1,2}):(\d{2})(?= |$)/);
  if (time && (+time[1] > 23 || +time[2] > 59))
    return set("Уточни время в формате 08:30.");
  const clock = time ? time[1].padStart(2, "0") + ":" + time[2] : null;
  const simplified = t
    .replace(calendar, " ")
    .replace(time?.[0] || "", " ")
    .replace(/(\d+) с половиной/g, "$1,5")
    .replace(/(\d+) ровно/g, "$1")
    .replace(/\s+/gu, " ")
    .trim();
  const value = valueOf(simplified);
  if (editCue.test(t)) {
    if (/список|все|всё|всю|несколько|всех/.test(t))
      return set("Можно изменить только одну запись за раз.");
    if (t.includes("?") || (/\d/.test(simplified) && !value))
      return set("Уточни действие и одно значение веса.");
    return modify(ctx, simplified, dates, value, id);
  }
  if (
    state.ask &&
    !value &&
    dates.length === 1 &&
    /^(?:за |лучше за |нет,? за )/.test(t) &&
    !t.includes("?")
  )
    return set("Хорошо, за " + ru(dates[0]) + ". Сколько показали весы?", {
      ask: true,
      date: dates[0],
    });
  if (
    state.topic === "weight" &&
    /^(?:а )?(?:за )?(?:неделю|месяц|\d+ (?:день|дня|дней))\??$/.test(t)
  ) {
    const metric = state.metric || "динамика";
    return keep(
      await history(ctx, metric + " за " + t.replace(/^(а )?(за )?/, ""), []),
      metric,
    );
  }
  if (dates.length && /^(мой )?вес( за)? *[?]?$/.test(simplified))
    return keep(await history(ctx, t, dates));
  if (
    /^(запиши |внеси |зафиксируй )?(мой )?вес( за)?[.:]?$/.test(simplified) &&
    dates.length < 2
  )
    return set("Сколько килограммов показали весы?", {
      ask: true,
      date: dates[0] || today,
    });
  if (/^(а )?(сегодня|вчера|позавчера)\??$/.test(t) && state.topic !== "weight")
    return set("Что показать за этот день? Напиши «Вес за вчера?».", {
      topic: null,
    });
  if (
    readCue.test(t) ||
    /^а за |^а (вчера|сегодня|позавчера)|^за неделю/.test(t) ||
    (dates.length && !value && !simplified.replace(/[?]/g, ""))
  ) {
    const request = /^а за неделю|^а за месяц/.test(t) ? "динамика " + t : t;
    const metric = /средн/.test(request)
      ? "средний"
      : /миним/.test(request)
        ? "минимум"
        : /максим/.test(request)
          ? "максимум"
          : /истори|список/.test(request)
            ? "история"
            : "динамика";
    return keep(await history(ctx, request, dates), metric);
  }
  if (dates.length > 1) return set("Пришли по одному измерению с датой.");
  if (state.edit && value && /^\d+(?:[.,]\d+)? *(?:кг)?$/.test(simplified)) {
    const pending = { ...state.edit, ...value, kind: "edit" };
    return set(
      "Исправить запись №" +
        pending.mid +
        " на " +
        label(pending) +
        "? Да или нет?",
      { pending },
    );
  }
  if (/^(?:за |[а-я]+ за )\d+(?:[.,]\d+)?$/.test(t)) return set(invalidDate);
  if (!state.ask && /^\d+([.,]\d+)?$/.test(t))
    return set("Уточни, это вес? Напиши «Вес 82,5 кг».", { topic: null });
  if (/(?:от |между )?\d+ +(или|до) +\d+/.test(simplified))
    return set("Укажи одно точное значение веса.");
  const direct = value && directReading(simplified, state.ask, dates.length);
  if (
    value &&
    !t.includes("?") &&
    (direct ||
      !/[а-я] (?:феврал|январ|марта|недел|месяц|назад)/.test(simplified))
  ) {
    const measured = await stamp(
      dates[0] ||
        (state.ask && !/вес|вешу/.test(t) ? state.date : today) ||
        today,
      clock,
    );
    if (!measured) return set(invalidDate);
    const pending = {
      ...value,
      kind: "create",
      original: mid,
      measured,
      time_known: !!clock,
    };
    if (direct) return save(ctx, pending);
    const decision =
      /^на весах /.test(t) && !t.includes("сегодня")
        ? "weight"
        : await ai(t, {
            topic: state.topic,
            waiting: !!state.ask,
            metric: state.metric,
            hasFocus: !!state.focus,
          });
    if (decision === "correct" && state.focus && !dates.length)
      return modify(ctx, "ошибся", [], value, state.focus);
    if (decision === "weight") {
      return set("Записать вес тела за " + label(pending) + "? Да или нет?", {
        pending,
      });
    }
  } else if (!/\d/.test(simplified)) {
    const intent = await ai(t, {
      topic: state.topic,
      waiting: !!state.ask,
      metric: state.metric,
      hasFocus: !!state.focus,
    });
    if (["food_day", "food_week", "food_left"].includes(intent)) {
      return nutrition(
        ctx,
        {
          food_day: "питание сегодня",
          food_week: "питание за неделю",
          food_left: "сколько осталось до цели",
        }[intent],
      );
    }
    if (intent === "ask")
      return set("Сколько показали весы?", {
        ask: true,
        date: dates[0] || today,
      });
    if (intent === "month" || intent === "average") {
      const metric = intent === "month" ? "динамика" : "средний";
      return keep(
        await history(
          ctx,
          metric + " " + (intent === "month" ? "за месяц" : t),
          dates,
        ),
        metric,
      );
    }
    if (["latest", "history", "week"].includes(intent))
      return keep(
        await history(
          ctx,
          { latest: "вес?", history: "история", week: "динамика за неделю" }[
            intent
          ],
          dates,
        ),
        intent === "history" ? "история" : "динамика",
      );
  }
  return set("Не смог точно определить запрос. " + help, { topic: null });
}

export async function answer(db, row, ai, tz = "Europe/Moscow") {
  const { bot, owner, body, mid, at_time: at } = row;
  const query = async (sql, args = []) =>
    (await db.query(sql, [bot, owner, ...args])).rows;
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const fmtTime = new Intl.DateTimeFormat("ru-RU", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const day = (d) => fmt.format(new Date(d));
  const clock = (d) => fmtTime.format(new Date(d));
  const today = day(at);
  const label = (r) =>
    ru(day(r.measured)) +
    (r.time_known ? " " + clock(r.measured) : "") +
    " — " +
    kg(r.grams);
  const stamp = async (date, time) => {
    if (!time && date === today) return at;
    const [r] = await query(
      `SELECT (($3::date + COALESCE($4::time,($5::timestamptz AT TIME ZONE $6)::time))
      AT TIME ZONE $6) AS ts WHERE $1::bigint IS NOT NULL AND $2::bigint IS NOT NULL`,
      [date, time, at, tz],
    );
    return r.ts <= at && day(r.ts) === date && (!time || clock(r.ts) === time)
      ? r.ts
      : null;
  };
  await query(
    "INSERT INTO fit3.dialog(bot,owner,state) VALUES($1,$2,'{}') ON CONFLICT DO NOTHING",
  );
  const [{ state: old }] = await query(
    "SELECT state FROM fit3.dialog WHERE bot=$1 AND owner=$2 FOR UPDATE",
  );
  const age = at - old.time;
  const state =
    old.schema === 2 && age >= 0 && age < 900000 && day(old.time) === today
      ? old
      : {};
  const set = async (reply, patch = {}) => {
    const next = {
      schema: 2,
      time: +at,
      topic: "weight",
      ...(patch.pending ? { promptMid: mid } : {}),
      ...patch,
    };
    await query("UPDATE fit3.dialog SET state=$3 WHERE bot=$1 AND owner=$2", [
      next,
    ]);
    return reply;
  };
  const keep = (reply, metric) =>
    set(reply, {
      ...(state.ask || state.edit || state.pending ? state : {}),
      ...(metric ? { metric } : {}),
    });
  const chat = await personal({ query, today, tz, at, state, set }, body, ai);
  if (chat !== undefined) return chat;
  const overviewReply = await overview({ query, today, tz, at }, body, ai);
  if (overviewReply) return overviewReply;
  const wellness = await recovery({ query, set, today, mid }, body);
  if (wellness !== undefined) return wellness;
  const workout = await training(
    { query, set, state, today, at, mid },
    body,
    ai,
  );
  if (workout !== undefined) return workout;
  let foodText = body;
  // Resolve indirect food questions before the weight router sees "последние".
  if (
    /съесть|съедено|по рациону|по еде|по белкам|по жирам|по углеводам/i.test(
      body,
    ) &&
    /напомни|сколько|что |покажи|итог/i.test(body) &&
    !/вес|кг/i.test(body)
  ) {
    let intent;
    try {
      intent = await ai(body, { topic: "food" });
    } catch {}
    const mapped = {
      food_day: "питание сегодня",
      food_week: "питание за неделю",
      food_left: "сколько осталось до цели",
    };
    if (!Object.hasOwn(mapped, intent))
      return "Уточни запрос: питание сегодня, за неделю или остаток до цели?";
    foodText = mapped[intent];
  }
  const food = await nutrition(
    { query, set, state, today, day, at, mid, owner },
    foodText,
  );
  if (food !== undefined) return food;
  let offline = false;
  const safeAI = async (...args) => {
    try {
      return await ai(...args);
    } catch {
      offline = true;
      if (/^на весах сегодня \d{2,3}([.,]\d{1,3})?( кг)?$/.test(args[0]))
        return "weight";
      return "unknown";
    }
  };
  const reply = await route(
    {
      query,
      set,
      keep,
      mid,
      state,
      today,
      at,
      tz,
      day,
      clock,
      label,
      stamp,
      owner,
    },
    body,
    safeAI,
  );
  return offline
    ? "AI недоступен. " + (reply.includes("Да или нет?") ? reply : help)
    : reply;
}
