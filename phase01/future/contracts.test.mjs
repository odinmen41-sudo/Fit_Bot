import test from "node:test";
import assert from "node:assert/strict";
import {
  Product,
  Meal,
  Recipe,
  candidate,
  clarify,
  summarize,
  dispatch,
} from "./contracts.mjs";

const g = (value) => ({ value, unit: "g" });
const ref = { id: "oats", version: 1 };
const oats = Product.parse({
  ...ref,
  name: "Овсяная каша",
  source: "fixture",
  preparation: "cooked_water",
  fatPercent: null,
  basis: g(100),
  macros: { kcal: 71, protein: 2.54, fat: 1.52, carbs: 12 },
});
const meal = (...items) =>
  Meal.parse({
    owner: "synthetic",
    id: "meal1",
    version: 1,
    kind: "eaten",
    at: "2026-10-10T12:00:00Z",
    items,
  });
const draft = meal(
  candidate("овсяная каша", "a"),
  candidate("яблоко 125 г", "b"),
);
const prompt = {
  owner: "synthetic",
  meal: "meal1",
  version: 1,
  target: "a",
  field: "preparation",
  expires: "2026-10-10T12:15:00Z",
};
const now = Date.parse(draft.at);
const prepared = clarify(draft, prompt, draft.owner, "на воде", now);
const followup = { ...prompt, version: 2, field: "quantity" };
const completed = clarify(
  JSON.parse(JSON.stringify(prepared)),
  followup,
  draft.owner,
  "250 граммов",
  now + 500,
);
const entry = { ...completed.items[0], product: ref };
const recipe = Recipe.parse({
  owner: draft.owner,
  id: "r",
  version: 1,
  name: "Порция",
  yield: g(150),
  ingredients: [{ product: ref, quantity: g(100) }],
});
const portion = {
  ...candidate("Порция 75 г", "p"),
  recipe: { id: "r", version: 1 },
};
const long =
  "Бутерброд с индейкой и сыром 15% — 200 г, 2 яйца, 1 помидор, суп 250 г, свекла 150 г, компот 150 мл";
const list = long.split(", ").map((part, i) => candidate(part, String(i)));

test("six source fragments keep order, quantity and unit", () => {
  assert.equal(list.map((i) => i.raw).join(", "), long);
  assert.deepEqual(
    list.map((i) => i.quantity),
    [
      g(200),
      { value: 2, unit: "piece" },
      { value: 1, unit: "piece" },
      g(250),
      g(150),
      { value: 150, unit: "ml" },
    ],
  );
  assert.equal(list[0].fatPercent, 15);
});
test("fat percentage alone is not mass", () =>
  assert.equal(candidate("сыр 15%", "x").quantity, null));
test("decimal percentage and decimal amount", () => {
  const food = candidate("кефир 2,5% 200,5 мл", "x");
  assert.equal(food.fatPercent, 2.5);
  assert.deepEqual(food.quantity, { value: 200.5, unit: "ml" });
});
test("ambiguous quantity needs clarification", () =>
  assert.equal(candidate("сыр 50 г или 100 г", "x").quantity, null));
test("water clarification survives serialization and retains apple", () => {
  assert.equal(completed.items[0].preparation, "cooked_water");
  assert.deepEqual(completed.items[0].quantity, g(250));
  assert.deepEqual(completed.items[1], draft.items[1]);
  assert.equal(draft.items[0].preparation, null);
});
test("known subset and missing IDs reported independently", () => {
  const summary = summarize(meal(entry, draft.items[1]), [oats]);
  assert.deepEqual(summary.kcal, { subtotal: 177.5, missing: ["b"] });
  assert.equal(summary.protein.subtotal, 6.35);
});
for (const [id, patch] of Object.entries({
  expired: { expires: draft.at },
  foreign: { owner: "different" },
  wrongMeal: { meal: "other" },
  missingItem: { target: "c" },
  wrongVersion: { version: 2 },
}))
  test("prompt " + id, () =>
    assert.throws(() =>
      clarify(draft, { ...prompt, ...patch }, draft.owner, "на воде", now),
    ),
  );
test("duplicate followup cannot modify completed version", () =>
  assert.throws(() => clarify(completed, followup, draft.owner, "300 г", now)));
test("without precise answer ask again", () =>
  assert.throws(() => clarify(draft, prompt, draft.owner, "не на воде", now)));
test("plan excluded from consumption", () =>
  assert.throws(() => summarize({ ...meal(entry), kind: "plan" }, [oats])));
test("no ml to g conversion", () =>
  assert.equal(
    summarize(meal({ ...entry, quantity: { value: 250, unit: "ml" } }), [oats])
      .kcal.subtotal,
    null,
  ));
test("dry oats are not cooked oats", () =>
  assert.equal(
    summarize(meal({ ...entry, preparation: "dry" }), [oats]).kcal.subtotal,
    null,
  ));
test("milk preparation without reference stays unknown", () => {
  const milk = clarify(draft, prompt, draft.owner, "на молоке", now);
  assert.equal(milk.items[0].preparation, "cooked_milk");
  assert.deepEqual(
    summarize(meal({ ...entry, preparation: milk.items[0].preparation }), [
      oats,
    ]).kcal,
    { subtotal: null, missing: ["a"] },
  );
});
test("unknown never rendered as dietary zero", () => {
  const summary = summarize(meal(entry), [
    { ...oats, macros: { ...oats.macros, protein: null, fat: 0 } },
  ]);
  assert.equal(summary.protein.subtotal, null);
  assert.equal(summary.fat.subtotal, 0);
});
test("recipe yield and version", () =>
  assert.equal(summarize(meal(portion), [oats], [recipe]).kcal.subtotal, 35.5));
test("no cross-owner recipe", () =>
  assert.equal(
    summarize(meal(portion), [oats], [{ ...recipe, owner: "foreign" }]).kcal
      .subtotal,
    null,
  ));
test("recipe never replaced by latest version", () =>
  assert.equal(
    summarize(meal(portion), [oats], [{ ...recipe, version: 2 }]).kcal.subtotal,
    null,
  ));
test("unknown ingredient keeps recipe incomplete", () =>
  assert.equal(summarize(meal(portion), [], [recipe]).kcal.subtotal, null));
test("duplicate items rejected", () => assert.throws(() => meal(entry, entry)));
const base = { owner: draft.owner, mid: "m123" };
test("text and voice call the same coordinator with identical data", async () => {
  const receive = ({ text, ...ids }) => ({
    ...ids,
    items: text.split(", ").map((value, i) => candidate(value, String(i))),
  });
  const typed = await dispatch({ ...base, text: long }, assert.fail, receive);
  const spoken = await dispatch(
    { ...base, voice: "audio" },
    async () => long,
    receive,
  );
  assert.deepEqual(spoken, typed);
  assert.deepEqual(spoken.items, list);
});
test("failed transcription never reaches coordinator", async () => {
  let called = false;
  await assert.rejects(
    dispatch(
      { ...base, voice: "audio" },
      async () => {
        throw Error("offline");
      },
      () => (called = true),
    ),
    /offline/,
  );
  assert.equal(called, false);
});
test("empty transcript rejected", async () =>
  assert.rejects(
    dispatch(
      { ...base, voice: "audio" },
      async () => " ",
      () => {},
    ),
  ));
test("text and audio together rejected", async () =>
  assert.rejects(
    dispatch(
      { ...base, text: "x", voice: "audio" },
      async () => "x",
      () => {},
    ),
  ));
