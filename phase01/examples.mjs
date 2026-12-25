import assert from "node:assert/strict";
import { worker } from "./core.mjs";

export async function examples(t, db) {
  await t.test("transcript from isolated owner", async () => {
    let id = 0,
      updates = [];
    const outputs = [];
    const poll = worker(
      db,
      11,
      101,
      async (method, data) => {
        if (method === "getUpdates") return updates.splice(0);
        outputs.push(data.text);
      },
      async () => {
        throw Error("offline");
      },
    );
    for (const text of [
      "Вчера весил 83,2 кг",
      "Запиши вес",
      "А сколько было вчера?",
      "82,5",
      "Какой мой вес?",
      "А вчера?",
      "Как изменился за неделю?",
      "Исправь последний вес на 82,3",
      "да",
      "Удали последнюю запись",
      "нет",
      "Покажи последние пять измерений",
      "Средний вес за неделю",
      "Хочу весить 75 кг",
      "Список записей",
    ]) {
      id++;
      updates.push({
        update_id: id,
        message: {
          date: 1798000000 + id,
          chat: { type: "private", id: 101 },
          from: { id: 101 },
          message_id: id,
          text,
        },
      });
      await poll();
      assert.equal(outputs.length, id);
      if (process.env.SHOW_SYNTHETIC)
        console.log(
          "| " + text + " | " + outputs.at(-1).replaceAll("\n", "<br>") + " |",
        );
    }
    const result = await db.query(
      "SELECT grams FROM fit3.measurements WHERE bot=11 AND NOT deleted ORDER BY measured",
    );
    assert.deepEqual(
      result.rows.map((r) => r.grams),
      [83200, 82300],
    );
  });
}
