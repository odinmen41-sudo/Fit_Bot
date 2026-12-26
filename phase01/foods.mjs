import usda from "./usda.mjs";
import { additions, matchVariant } from "./catalog.mjs";
import { candidate, Product, summarize } from "./future/contracts.mjs";
export const keys = ["kcal", "protein", "fat", "carbs"];
export const macros = (a) => Object.fromEntries(keys.map((k, i) => [k, a[i]]));
const ref = (p) => ({ id: p.id, version: p.version });
const catalog = [
  [
    "oats",
    "овсянка на молоке",
    "cooked_milk",
    "cereals/grits-3",
    102,
    3.2,
    4.1,
    14.2,
  ],
  [
    "oats",
    "овсянка на воде",
    "cooked_water",
    "cereals/grits-2",
    88,
    3,
    1.7,
    15,
  ],
  ["oats", "сухие хлопья", "dry", "cereals/grits-7", 352, 12.5, 6.2, 61],
  [
    "rice",
    "рис варёный",
    "cooked_water",
    "cereals/rice-7",
    116,
    2.2,
    0.5,
    24.9,
  ],
  ["rice", "рис сухой", "dry", "cereals/rice-1", 344, 6.7, 0.7, 78.9],
  [
    "chicken",
    "грудка варёная",
    "cooked_water",
    "beef/chicken-18",
    137,
    29.8,
    1.8,
    0.5,
  ],
  ["milk", "молоко 2.5%", "other", "milk/milk-9", 52, 2.8, 2.5, 4.7],
  ["banana", "банан", "other", "fruit/banana", 96, 1.5, 0.5, 21],
  ["apple", "яблоко", "other", "fruit/apple", 47, 0.4, 0.4, 9.8],
  ["cucumber", "огурец", "other", "vegetable/cucumber-1", 11, 0.7, 0.1, 1.9],
  ["curd", "творог 5%", "other", "cheese/tvorog-11", 121, 17.2, 5, 1.8],
  [
    "beet",
    "свёкла варёная",
    "cooked_water",
    "vegetable/beet-2",
    49,
    1.8,
    0,
    10.8,
  ],
  ["egg", "яйцо", "other", "egg/egg-1", 157, 12.7, 11.5, 0.7],
].map(([group, name, preparation, path, ...values]) =>
  Product.parse({
    id: group + "-" + preparation,
    name,
    version: 1,
    source: "https://calorizator.ru/product/" + path,
    preparation,
    basis: { value: 100, unit: "g" },
    fatPercent: group === "milk" ? 2.5 : group === "curd" ? 5 : null,
    macros: macros(values),
  }),
);
catalog.push(
  ...additions,
  ...usda.map(([id, name, description, ...values]) =>
    Product.parse({
      id: "usda-" + id,
      name,
      version: 1,
      source: "https://fdc.nal.usda.gov/food-details/" + id + "/nutrients",
      preparation: /сух/.test(name)
        ? "dry"
        : /варен/.test(name)
          ? "cooked_water"
          : "other",
      basis: { value: 100, unit: "g" },
      fatPercent: /milkfat/.test(description)
        ? Number(name.match(/(\d+)%/)[1])
        : null,
      macros: macros(values),
    }),
  ),
);
const aliases = new Map([
  ["яичного белка", "яичный белок сырой"],
  ["сырого яичного белка", "яичный белок сырой"],
  ["яичный белок", "яичный белок сырой"],
  ["сывороточного протеина", "сывороточный протеин"],
  ["вареной киноа", "киноа вареная"],
  ["сухой киноа", "киноа сухая"],
  ["вареного булгура", "булгур вареный"],
  ["запеченной грудки индейки без кожи", "грудка индейки запеченная без кожи"],
  ["груши", "груша"],
  ["клубники", "клубника"],
  ["малины", "малина"],
]);
export const products = (p) => [...catalog, ...p.products];
export const qty = (q) =>
  q
    ? q.value + " " + { g: "г", ml: "мл", piece: "шт" }[q.unit]
    : "порция неизвестна";
export function split(text) {
  return text
    .replace(/(\d),(?=\d)/g, "$1.")
    .split(/\s*[,;+\n]\s*|\s+и\s+(?=\d)|(?<=\d\s?(?:г|мл|граммов))\s+и\s+/u)
    .filter(Boolean);
}
export function identify(raw, id, p, references = catalog) {
  const i = candidate(raw, id);
  if (i.quantity?.value > 100000) throw Error("quantity");
  const name = raw
    .replace(/^(\d+) (?=яйц|яиц|помидор)/, "")
    .replace(/\d+(?:\.\d+)?\s*(граммов|грамма|грамм|мл|г|шт)(?![а-я])/gu, "")
    .trim();
  const recipe =
    p.recipes.findLast((x) => x.name === name) ??
    p.recipes.findLast(
      (x) => /[бвгджзклмнпрстфхцчшщ]$/.test(x.name) && name === x.name + "а",
    );
  const custom = p.products.findLast((x) => x.name === name);
  const variant =
    references.find(
      (x) => x.id.startsWith("usda-") && x.name === (aliases.get(name) ?? name),
    ) ?? matchVariant(name, references);
  if (recipe) i.recipe = ref(recipe);
  else if (custom) i.product = ref(custom);
  else if (variant) {
    i.product = ref(variant);
    i.preparation = variant.preparation;
  } else {
    const food = name
      .replace(/\d+(?:\.\d+)?\s*%/g, "")
      .replace(
        /(?:на воде|на молоке|сух[а-я]*|варен[а-я]*|отварн[а-я]*|готов[а-я]*|курин[а-я]*|белый|белого)/g,
        "",
      )
      .trim();
    const group = /^банан(а|ов)?$/.test(food)
      ? "banana"
      : /^яблок(о|а)?$/.test(food)
        ? "apple"
        : /^огур(ец|ца|цов)$/.test(food)
          ? "cucumber"
          : /^творог[ау]?$/.test(food)
            ? "curd"
            : /^свекл[аыу]$/.test(food)
              ? "beet"
              : /^(овсян[а-я]*(?:\s+каш[а-я]*)?|хлопь[а-я]*)$/.test(food)
                ? "oats"
                : /^рис[ау]?$/.test(food)
                  ? "rice"
                  : /^грудк[аиу]$/.test(food)
                    ? "chicken"
                    : /^молок[оа]$/.test(food)
                      ? "milk"
                      : /^(?:\d+ )?(яйц[ао]|яиц)$/.test(food)
                        ? "egg"
                        : null;
    if (/сух/.test(name)) i.preparation = "dry";
    else if (
      /варен|отварн|готов/.test(name) &&
      !i.preparation &&
      group !== "oats"
    )
      i.preparation = "cooked_water";
    if (!i.preparation && ["rice", "chicken"].includes(group))
      i.preparation = "cooked_water";

    const found = references.find(
      (c) =>
        c.id === group + "-" + (i.preparation || "other") &&
        c.fatPercent === i.fatPercent,
    );
    if (found) i.product = ref(found);
  }
  return i;
}
export function question(i) {
  if (
    !i.product &&
    !i.recipe &&
    /творог/.test(i.raw) &&
    i.fatPercent === null &&
    i.quantity
  )
    return "Какая жирность творога в %?";
  if (!i.quantity) return "Сколько было «" + i.raw + "»? Укажи г, мл или шт.";
  if (!i.recipe && !i.product && !i.preparation && /овсян|хлопь/.test(i.raw))
    return "Овсянка на воде, на молоке или сухая?";
  if (
    !i.product &&
    !i.recipe &&
    /^\s*(?:\d+(?:\.\d+)?\s*(?:мл|г)\s*)?молок[оа](?:\s*\d+\s*(?:мл|г))?$/.test(
      i.raw,
    ) &&
    i.fatPercent === null
  )
    return "Какая жирность молока в %?";
}
export function label(i, p) {
  const entry = i.recipe
    ? p.recipes.find(
        (x) => x.id === i.recipe.id && x.version === i.recipe.version,
      )
    : products(p).find(
        (x) => x.id === i.product?.id && x.version === i.product.version,
      );
  return (
    (entry
      ? entry.name + (i.recipe ? " v" + entry.version : "")
      : i.raw + " (нет состава)") +
    " · " +
    qty(i.quantity)
  );
}
export function totals(meals, p, goal) {
  const sums = meals.map((m) => summarize(m, products(p), p.recipes));
  const missing = new Set();
  const result = keys.map((k, index) => {
    let n = null;
    sums.forEach((s, j) => {
      if (s[k].subtotal !== null) n = (n ?? 0) + s[k].subtotal;
      for (const id of s[k].missing)
        missing.add(
          label(
            meals[j].items.find((i) => i.id === id),
            p,
          ),
        );
    });
    const v = goal
      ? sums.some((s) => s[k].missing.length)
        ? null
        : goal[k] - (n ?? 0)
      : n;
    return (
      ["ккал", "Б", "Ж", "У"][index] +
      " " +
      (v === null ? "?" : Number(v.toFixed(2)) + (index ? " г" : ""))
    );
  });
  return (
    "Оценка · " +
    result.join(" · ") +
    (missing.size
      ? "\nНеполные данные (не ноль): " + [...missing].join(", ")
      : "")
  );
}
