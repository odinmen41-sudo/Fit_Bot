import { Meal, Recipe, Product, candidate } from "./future/contracts.mjs";
import {
  keys,
  identify,
  split,
  macros,
  products,
  qty,
  label,
  totals,
  question,
} from "./foods.mjs";

const normalize = (s) =>
  s
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/(\d),(?=\d)/g, "$1.")
    .trim()
    .replace(/[.!]+$/, "");
const numbers = (s) =>
  s
    .split(/[\s/;,]+/)
    .filter(Boolean)
    .map(Number);
const valid = (a) =>
  a.length === 4 && a.every((x) => Number.isFinite(x) && x >= 0 && x < 100000);
const intake =
  /^(?:(?:сегодня|вчера|утром|вечером|я)\s+)*(?:съел[аи]?|поел[аи]?|выпил[аи]?|еще|добавь(?: в питание)?|завтрак|обед|ужин|перекус|на завтрак|на обед|на ужин|перекусил[а]?)(?:\s*[:—-]\s*|\s+)/;
const edit = /^(исправь|поменяй|измени|удали|убери)\s+/;
const help =
  "Питание · «Съел 250 г овсянки», «КБЖУ сегодня», «Питание за неделю», «Цель КБЖУ 2200 120 80 250». Формат цели — ккал, белки, жиры, углеводы в граммах. Справочник — /foods.";
export async function nutrition(
  { query, set, state, today, day, at, mid, owner },
  body,
  references,
) {
  let t = normalize(body)
    .replace(/^по этикетке[: ]+/, "продукт ")
    .replace(/^мой рецепт /, "рецепт ")
    .replace(
      /^на (завтрак|обед|ужин) (?:я )?(съел[аи]?|выпил[аи]?|поел[аи]?) /,
      "$2 ",
    )
    .replace(
      /^(?:поправь|исправь|поменяй) (.+?),? (?:было|там было|на самом деле) (\d.*)$/,
      "исправь $1 на $2",
    );
  const lookup = t.match(
    /^(?:\/foods|найди продукт|справочник продуктов)(?: (.+))?$/,
  );
  const pending = state.food;
  if (pending && /^(молоке|воде)$/.test(t)) t = "на " + t;
  if (
    pending &&
    /^\d+(?:\.\d+)?$/.test(t) &&
    pending.meal.items.some(
      (i) => i.id === pending.target && !i.quantity && /овсян/.test(i.raw),
    )
  )
    t += " г";
  if (state.topic === "food" && /^(а )?(за неделю|вчера|сегодня)\??$/.test(t))
    t = "питание " + t;
  if (/^(моя )?цель кбжу\?$/.test(t)) t = "покажи цель кбжу";

  if (
    /^(?:бутерброд |овсянк[аиу] |рис |грудк[аиу] |яйца |молоко )/.test(t) &&
    /\d+\s*(?:г|мл|шт)/.test(t) &&
    !t.includes("?")
  )
    t = "съел " + t;
  const fact = intake.test(t) && !/(?:вес|кг|килограмм|шаг|жим|подход)/.test(t);
  if (
    fact &&
    /(?:не записывай|не надо|потом|на завтра|не буду|план|не хочу|не буду|пример|завтра|собираюсь|не доел)/.test(
      t,
    )
  )
    return "Не записал. Нужен факт приёма пищи.";
  const summary =
    /кбжу|калори|питани|что (?:я )?(?:сегодня |вчера )?(?:ел|съел)|осталось до (?:моей )?цели/.test(
      t,
    );
  const changing = edit.test(t) && !/(вес|кг|измерен|замер)/.test(t);
  const favorite = t.match(
    /^(запомни блюдо|повтори блюдо) ([а-яa-z0-9 -]{1,48})$/,
  );
  const definition = /^(?:рецепт|продукт) /.test(t);
  if (t === "/food") return help;
  if (
    !favorite &&
    t !== "подтверждаю цель" &&
    !pending &&
    !fact &&
    !summary &&
    !definition &&
    !changing &&
    !lookup &&
    !/^(?:цель |моя цель )\d+ ккал/.test(t)
  )
    return;
  const [{ data: p } = { data: { products: [], recipes: [] } }] = await query(
    "SELECT data FROM fit3.food_profile WHERE bot=$1 AND owner=$2 FOR UPDATE",
  );
  const saveProfile = () =>
    query(
      "INSERT INTO fit3.food_profile VALUES ($1,$2,$3) ON CONFLICT(bot,owner) DO UPDATE SET data=excluded.data",
      [p],
    );
  const finish = (s, food = null) => set(s, { topic: "food", food });
  const date = /вчера/.test(t)
    ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
    : today;
  const lines = (m) => m.items.map((i) => label(i, p)).join("\n");
  if (t === "подтверждаю цель") {
    if (!state.newGoal) return "Нет актуальной новой цели.";
    p.goal = state.newGoal;
    await saveProfile();
    return finish("Цель КБЖУ обновлена.");
  }
  if (favorite) {
    const [, op, name] = favorite;
    p.favorites ??= [];
    if (op === "запомни блюдо") {
      const [last] = await query(
        "SELECT meal FROM fit3.food_meal WHERE bot=$1 AND owner=$2 AND day=$3 AND NOT deleted ORDER BY mid DESC LIMIT 1",
        [today],
      );
      if (!last) return "Сегодня нет блюд.";
      p.favorites = p.favorites.filter((x) => x.name !== name);
      p.favorites.push({ name, items: last.meal.items });
      await saveProfile();
      return "Запомнил " + name + "\n" + lines(last.meal);
    }
    const saved = p.favorites.find((x) => x.name === name);
    if (!saved) return "Блюдо не найдено.";
    if (pending) return "Сначала заверши уточнение блюда.";
    const m = Meal.parse({
      id: String(mid),
      owner: String(owner),
      at: at.toISOString(),
      version: 1,
      kind: "eaten",
      items: saved.items,
    });
    await query("INSERT INTO fit3.food_meal VALUES ($1,$2,$3,$4,$5,false)", [
      mid,
      today,
      m,
    ]);
    return finish(
      "Записано · " + name + "\n" + lines(m) + "\n" + totals([m], p),
    );
  }
  if (t === "покажи цель кбжу")
    return p.goal
      ? "Цель · ккал / Б / Ж / У · " + keys.map((k) => p.goal[k]).join(" / ")
      : "Цель пока не задана.";
  if (lookup) {
    const [, filter = "", num = "1"] =
      lookup[1]?.match(/^(.*?)(?: ?(\d+))?$/) || [];
    const page = Math.max(1, Number(num));
    const list = [...products(p), ...p.recipes].filter((x) =>
      x.name.replaceAll("ё", "е").includes(filter),
    );
    const part = list.slice((page - 1) * 12, page * 12);
    if (!part.length)
      return "Ничего не найдено. Добавь по упаковке, например «По этикетке сок: 100 мл; 45 0 0 11».";
    return (
      "Ккал / Б / Ж / У · справочные оценки · " +
      page +
      "/" +
      Math.ceil(list.length / 12) +
      "\n" +
      part
        .map(
          (x) =>
            x.name +
            " v" +
            x.version +
            " · " +
            (x.basis
              ? qty(x.basis) +
                " · " +
                keys.map((k) => x.macros[k] ?? "?").join("/") +
                " · " +
                x.source
              : "выход " + qty(x.yield)),
        )
        .join("\n") +
      (list.length > page * 12
        ? "\nДальше — /foods " + (filter ? filter + " " : "") + (page + 1)
        : "") +
      "\nПоиск — «Найди продукт киноа»."
    );
  }
  if (
    /^(?:моя )?(?:цель|цели|установи цель|задай цель) (?:кбжу|\d+ ккал)/.test(
      t,
    ) &&
    !t.includes("?")
  ) {
    const a = numbers(
      t
        .replace(/^.*?(?=\d)/, "")
        .replace(/ккал|граммов|[бжу] |г(?![а-я])/g, " "),
    );
    if (/-\s*\d/.test(t) || !valid(a) || !a[0]) return help;
    if (p.goal)
      return set(
        "Новая цель КБЖУ " + a.join(" / ") + ". Напиши «подтверждаю цель».",
        { newGoal: macros(a) },
      );
    p.goal = macros(a);
    await saveProfile();
    return "Дневная цель КБЖУ сохранена · " + a.join(" / ");
  }
  if (definition) {
    const parts = t.split(/\s*[:;]\s*/);
    const name = parts[0].replace(/^\S+ /, "").trim();
    if (!name || name.length > 60 || parts.length !== 3)
      return "Пример: рецепт плов: 100 г сухого риса, 200 г грудки; выход 450 г";
    const recipe = t.startsWith("рецепт");
    const list = recipe ? p.recipes : p.products;
    if ((recipe ? p.products : p.recipes).some((x) => x.name === name))
      return "Это имя уже занято.";
    const id = "own-" + name,
      version = list.filter((x) => x.id === id).length + 1;
    try {
      if (recipe) {
        const ingredients = split(parts[1])
          .map((s, j) => identify(s, String(j), p))
          .map((i) => ({ product: i.product, quantity: i.quantity }));
        list.push(
          Recipe.parse({
            id,
            version,
            owner: String(owner),
            name,
            ingredients,
            yield: candidate(parts[2], "out").quantity,
          }),
        );
      } else {
        const a = numbers(parts[2]);
        if (!valid(a)) throw Error();
        list.push(
          Product.parse({
            id,
            version,
            name,
            source: "данные пользователя",
            preparation: "other",
            fatPercent: null,
            basis: candidate(parts[1], "basis").quantity,
            macros: macros(a),
          }),
        );
      }
    } catch {
      return "Не сохранено. Нужны известные ингредиенты с количеством и выходом или «продукт сок: 100 мл; 45 0 0 11».";
    }
    await saveProfile();
    return "Сохранено · " + name + " v" + version;
  }
  const load = async (days) =>
    await query(
      "SELECT mid,meal,day::text AS date FROM fit3.food_meal WHERE bot=$1 AND owner=$2 AND NOT deleted AND day BETWEEN $3::date-($4::int-1) AND $3::date ORDER BY day DESC,mid DESC",
      [date, days],
    );
  if (summary && !fact && !changing && t !== "сохранить без кбжу") {
    const week = /недел|7 дн/.test(t),
      remaining = /остал|до цели/.test(t);
    const rows = await load(week ? 7 : 1);
    if (remaining && !p.goal) return "Цель пока не задана. " + help;
    if (!rows.length && !remaining)
      return (
        date + " · Нет записей питания за " + (week ? "неделю" : "день") + "."
      );
    const meals = rows.map((x) => x.meal);
    if (remaining)
      return (
        date +
        " · До дневной цели (минус означает превышение)\n" +
        totals(
          meals.filter((m, j) => rows[j].date === date),
          p,
          p.goal,
        )
      );
    const detail = week
      ? [...new Set(rows.map((r) => r.date))]
          .map(
            (d) =>
              d +
              " · " +
              totals(
                rows.filter((r) => r.date === d).map((r) => r.meal),
                p,
              ),
          )
          .join("\n")
      : rows.map((r) => "#" + r.mid + " " + lines(r.meal)).join("\n");
    return (
      (week
        ? "7 дней по " +
          date +
          " · дней с записями " +
          new Set(rows.map((r) => r.date)).size
        : date) +
      "\n" +
      totals(meals, p) +
      "\n" +
      detail
    );
  }
  if (pending && /^(отмена|нет|\/cancel)$/.test(t))
    return finish("Отменено. Питание не изменено.");
  if (changing) {
    const remove = /^(удали|убери)/.test(t);
    const [target, amount] = t
      .replace(edit, "")
      .replace(/^(на )/, " на ")
      .split(/\s+на\s+/);
    if (t.includes("?")) return "Не изменено. Укажи действие без вопроса.";
    const rows = await load(1);
    const key = target.replace(/#\d+|вчера|сегодня/g, "").trim();
    const midFilter = target.match(/#(\d+)/)?.[1];
    let matches = [];
    for (const r of rows) {
      if (midFilter && String(r.mid) !== midFilter) continue;
      for (const i of r.meal.items) {
        const name = normalize(label(i, p).split(" · ")[0]);
        if (
          (!key &&
            state.topic === "food" &&
            r === rows[0] &&
            r.meal.items.length === 1) ||
          (!key && midFilter) ||
          (key && name.split(/\s+/).includes(key)) ||
          name === key ||
          (key === "овсянку" && name.startsWith("овсянка"))
        )
          matches.push([r, i]);
      }
    }
    if (!matches.length)
      return /рис|овсян|грудк|питан|#|грамм/.test(t)
        ? "Не нашёл такую позицию. Проверь питание за день."
        : undefined;
    if (matches.length > 1)
      return (
        "Есть несколько позиций. Укажи номер и продукт, например «исправь рис #" +
        matches[0][0].mid +
        " на 200 г»."
      );
    const [r, item] = matches[0],
      m = r.meal;
    if (remove) m.items = m.items.filter((i) => i.id !== item.id);
    else {
      let q;
      try {
        q = candidate(amount || "", "q").quantity;
      } catch {}
      if (!q || q.value > 100000)
        return "Укажи новое количество, например 200 г.";
      item.quantity = q;
    }
    m.version++;
    await query(
      "UPDATE fit3.food_meal SET meal=$4,deleted=$5 WHERE bot=$1 AND owner=$2 AND mid=$3",
      [r.mid, m, !m.items.length],
    );
    return finish(
      (remove ? "Удалено" : "Исправлено") +
        " · " +
        date +
        " · " +
        label(item, p) +
        (m.items.length ? "\n" + totals([m], p) : ""),
    );
  }
  let draft;
  try {
    if (pending?.missing && t === "сохранить без кбжу") {
      draft = pending;
      draft.allowIncomplete = true;
    } else if (pending && !fact) {
      if (pending.missing)
        return "Уточнение сохранено. Напиши «сохранить без КБЖУ» или «отмена».";
      if (
        /^(?:на воде|на молоке|сухая|сухой|готовый|\d+(?:\.\d+)?\s*(?:%|г|грамма|грамм|граммов|мл|шт))$/.test(
          t,
        )
      ) {
        draft = pending;
        const i = draft.meal.items.find((i) => i.id === draft.target);
        const updated = identify(i.raw + " " + t, i.id, p, references);
        if (!updated.quantity || question(updated) === question(i))
          return question(i);
        Object.assign(i, updated);
      } else return;
    } else if (fact) {
      if (
        /\?|не ел|не съел|завтра |планир|хочу|можно|вместо|если |буду|позавчера|\d{1,2}\.\d{2}\.\d{2}/.test(
          t,
        )
      )
        return "Не записал. Уточни, что уже съедено и когда.";
      if (pending)
        return "Есть незавершённое блюдо. Ответь на уточнение или напиши «отмена».";
      const raw = t.replace(intake, "").replace(/^(?:сегодня|вчера) /, "");
      if (!/[а-яa-z]{2}/i.test(raw.replace(/граммов|грамма|грамм|мл|шт/g, "")))
        return;
      const items = split(raw).map((text, j) =>
        identify(text, String(j), p, references),
      );
      draft = {
        date,
        extra: /^еще /.test(t),
        meal: Meal.parse({
          id: String(mid),
          owner: String(owner),
          at: at.toISOString(),
          version: 1,
          kind: "eaten",
          items,
        }),
      };
    } else return;
  } catch {
    return "Не записал. Проверь количество и единицы измерения.";
  }
  const m = draft.meal;
  const next = m.items.find(question);
  if (next) return finish(question(next), { ...draft, target: next.id });
  const missing = m.items.find(
    (i) =>
      !i.recipe && !i.product && /овсян|хлопь/.test(i.raw) && i.preparation,
  );
  if (missing && !draft.allowIncomplete)
    return finish(
      "Нет состава для «" +
        missing.raw +
        "». Блюдо пока не записано. Напиши «сохранить без КБЖУ» или «отмена».",
      { ...draft, missing: true, target: missing.id },
    );
  if (!draft.extra) {
    const repeated = await query(
      "SELECT 1 FROM fit3.food_meal WHERE bot=$1 AND owner=$2 AND day=$3 AND NOT deleted AND meal->'items'=$4::jsonb AND (meal->>'at')::timestamptz BETWEEN $5::timestamptz-interval '60 seconds' AND $5::timestamptz",
      [draft.date, JSON.stringify(m.items), m.at],
    );
    if (repeated.length)
      return finish(
        "Эта порция уже записана. Для второй порции напиши «Ещё» и количество.",
      );
  }
  await query("INSERT INTO fit3.food_meal VALUES ($1,$2,$3,$4,$5,false)", [
    m.id,
    draft.date,
    m,
  ]);
  return finish(
    "Записано · " +
      draft.date +
      " #" +
      m.id +
      "\n" +
      lines(m) +
      "\n" +
      totals([m], p),
  );
}
