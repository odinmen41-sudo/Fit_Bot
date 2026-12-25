// Isolated prototype. No imports from the live worker and no storage side effects.
import { z } from "zod";

const key = z.string().trim().min(1);
const version = z.int().positive();
const amount = z.number().positive();
const quantity = z.strictObject({
  value: amount,
  unit: z.enum(["g", "ml", "piece"]),
});
const fields = ["kcal", "protein", "fat", "carbs"];
const macros = z.strictObject(
  Object.fromEntries(
    fields.map((k) => [k, z.number().nonnegative().nullable()]),
  ),
);
const reference = z.strictObject({ id: key, version });
const preparation = z.enum(["dry", "cooked_water", "cooked_milk", "other"]);
export const Product = reference.extend({
  name: key,
  source: key,
  preparation,
  basis: quantity,
  macros,
  fatPercent: z.number().min(0).max(100).nullable(),
});
export const Ingredient = z.strictObject({ product: reference, quantity });
export const Recipe = reference.extend({
  owner: key,
  name: key,
  yield: quantity,
  ingredients: z.array(Ingredient).min(1),
});
const item = z
  .strictObject({
    id: key,
    raw: key,
    quantity: quantity.nullable(),
    preparation: preparation.nullable(),
    fatPercent: z.number().min(0).max(100).nullable(),
    product: reference.nullable(),
    recipe: reference.nullable(),
  })
  .refine((i) => !(i.product && i.recipe));
export const Meal = z
  .strictObject({
    id: key,
    owner: key,
    version,
    at: z.iso.datetime({ offset: true }),
    kind: z.enum(["plan", "eaten"]),
    items: z.array(item).min(1),
  })
  .refine((m) => new Set(m.items.map((i) => i.id)).size === m.items.length);
export const Pending = z.strictObject({
  owner: key,
  meal: key,
  version,
  target: key,
  field: z.enum(["quantity", "preparation"]),
  expires: z.iso.datetime({ offset: true }),
});

// Extract attributes from a single candidate item, keeping the source phrase.
export function candidate(raw, id) {
  const lower = raw.toLowerCase().replace(/(\d),(?=\d)/g, "$1.");
  const fat = lower.match(/(\d+(?:\.\d+)?)\s*%/u);
  const masses = [
    ...lower.matchAll(
      /(?<![\d.−-])(\d+(?:\.\d+)?)\s*(граммов|грамма|грамм|мл|г|шт)(?![\p{L}\d])/gu,
    ),
  ];
  const pieces = lower.match(
    /^\s*(\d+)\s+(?:яйц[ао]|яиц|помидор(?:а|ов)?)\s*$/u,
  );
  const q =
    masses.length === 1
      ? {
          value: +masses[0][1],
          unit: { мл: "ml", шт: "piece" }[masses[0][2]] || "g",
        }
      : pieces
        ? { value: +pieces[1], unit: "piece" }
        : null;
  return item.parse({
    id,
    raw,
    quantity: q,
    product: null,
    recipe: null,
    fatPercent: fat ? +fat[1] : null,
    preparation: /на воде/.test(lower)
      ? "cooked_water"
      : /на молоке/.test(lower)
        ? "cooked_milk"
        : /сухая|сухой/.test(lower)
          ? "dry"
          : null,
  });
}

export function clarify(draft, prompt, owner, reply, now) {
  const meal = Meal.parse(draft),
    p = Pending.parse(prompt);
  const target = meal.items.find((i) => i.id === p.target);
  if (
    !target ||
    p.owner !== owner ||
    meal.owner !== owner ||
    p.meal !== meal.id ||
    p.version !== meal.version ||
    !Number.isFinite(now) ||
    Date.parse(p.expires) <= now ||
    meal.kind !== "eaten" ||
    target[p.field] !== null
  )
    throw Error("stale or foreign prompt");
  const answer = reply.toLowerCase().trim();
  const exact =
    p.field === "preparation"
      ? /^(на воде|на молоке|сухая|сухой)$/u
      : /^\d+(?:[.,]\d+)?\s*(г|грамм|грамма|граммов|мл|шт)$/u;
  if (!exact.test(answer)) throw Error("clarify");
  target[p.field] = candidate(reply, p.target)[p.field];
  if (target[p.field] === null) throw Error("clarify");
  // Re-resolve the catalog if the preparation has changed.
  if (p.field === "preparation") target.product = target.recipe = null;
  meal.version++;
  return meal;
}

function lookup(list, ref) {
  const found = list.filter(
    (x) => x.id === ref.id && x.version === ref.version,
  );
  return found.length === 1 ? found[0] : null;
}
const columns = (fn) => Object.fromEntries(fields.map((k) => [k, fn(k)]));
function scaled(values, basis, q) {
  return columns((k) =>
    !q || q.unit !== basis.unit || values[k] === null
      ? null
      : (values[k] * q.value) / basis.value,
  );
}
function productValues(products, i) {
  const product = lookup(products, i.product);
  if (
    !product ||
    (i.preparation && i.preparation !== product.preparation) ||
    (i.fatPercent != null && i.fatPercent !== product.fatPercent)
  )
    return columns(() => null);
  return scaled(product.macros, product.basis, i.quantity);
}

// Report only known subtotals. Consumers must display gaps next to each metric.
export function summarize(draft, catalog, recipes = []) {
  const meal = Meal.parse(draft);
  if (meal.kind !== "eaten") throw Error("not consumed");
  const products = catalog.map((p) => Product.parse(p));
  const own = recipes
    .map((r) => Recipe.parse(r))
    .filter((r) => r.owner === meal.owner);
  const rows = meal.items.map((i) => {
    if (i.product) return productValues(products, i);
    const recipe = i.recipe && lookup(own, i.recipe);
    if (!recipe) return columns(() => null);
    const parts = recipe.ingredients.map((x) => productValues(products, x));
    const total = columns((k) =>
      parts.some((x) => x[k] === null)
        ? null
        : parts.reduce((s, x) => s + x[k], 0),
    );
    return scaled(total, recipe.yield, i.quantity);
  });
  return columns((k) => {
    const known = rows.filter((x) => x[k] !== null);
    return {
      subtotal: known.length ? known.reduce((s, x) => s + x[k], 0) : null,
      missing: meal.items
        .filter((_, idx) => rows[idx][k] === null)
        .map((i) => i.id),
    };
  });
}

// Caller checks authorization and persists an inbox row before dispatch.
// Both sources reuse the same coordinator, passing only trusted identifiers.
export async function dispatch(
  { owner, mid, text, voice },
  transcribe,
  coordinate,
) {
  if ((voice != null) === (text != null)) throw Error("one input required");
  const envelope = { owner: key.parse(owner), mid: key.parse(mid) };
  const content = key
    .max(4096)
    .parse(voice != null ? await transcribe(voice) : text);
  return coordinate({ ...envelope, text: content });
}
