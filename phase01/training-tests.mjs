import assert from "node:assert/strict";
import {
  strength,
  exercise,
  cardio,
  metrics,
  comparison,
} from "./training-metrics.mjs";
export async function trainingTests(t, send, reboot, advance) {
  let id = 700;
  const say = async (text, re) => {
    const s = await send(++id, text);
    assert.match(s, re, text + " → " + s);
    return s;
  };
  await t.test(
    "training: live dialogue across restart and replay",
    async () => {
      await say("Начинаем тренировку груди.", /Начали/);
      await say("Жим лёжа 60 на 8", /480 кг/);
      await reboot();
      await say("80 на 5", /880 кг/);
      await say("90 на 3, два подхода", /1420 кг/);
      await send(id, "90 на 3, два подхода");
      await say("Последний подход был тяжёлый, RPE 8", /#4 .*RPE 8/);
      await say("Теперь жим гантелей по 24 кг, 3 по 10", /2860 кг/);
      await say("Кардио 30 минут", /30 мин/);
      const s = await say("Тренировка закончена.", /Подходов: 7/);
      assert.match(s, /2860 кг/);
      assert.match(s, /#4 жим лёжа · 90 кг × 3 · RPE 8/);
      assert.match(s, /Кардио: 30 мин/);
    },
  );
  await t.test("training: finished session, history and records", async () => {
    await reboot();
    await say("80 на 5", /Нет активной/);
    await say("История жима лёжа", /1420 кг/);
    await say("Мои рекорды", /90 кг × 3/);
    await say("Сравни тренировки", /нужны две/);
  });
  await t.test(
    "training: warm-up, no plans, edit, RIR and deletion",
    async () => {
      await say("Новая тренировка", /Начали/);
      await say("Разминка жим лёжа 20 на 10", /разминка: 1/);
      await say("Планирую жим лёжа 140 на 1", /не добавлены/);
      await say("Рабочий подход 80 на 5", /600 кг/);
      await say("RIR 0", /RIR 0/);
      await say("Исправь последний подход на 85 на 5", /625 кг/);
      await say("Сравни тренировки", /2860 кг/);
      await say("Удали подход #1", /425 кг/);
      await say("RPE 11", /Уточни/);
      await say("Самочувствие хорошее", /Сохранено/);
      await say("Комментарий: хорошая техника", /Сохранено/);
      await say("Текущая тренировка", /хорошая техника/);
    },
  );
  await t.test("training: stale day protected, explicit resume", async () => {
    advance();
    await say("90 на 5", /предыдущего дня/);
    await say("Продолжить тренировку", /425 кг/);
    await say("90 на 5", /875 кг/);
    await say("Рекорды жим лёжа", /90 кг × 5/);
  });
  await t.test("training: bodyweight, assistance and cardio", async () => {
    await say("Подтягивания 3 по 8", /свой вес/);
    await say("Подтягивания с противовесом 30 кг на 8", /противовес 30 кг/);
    await say("Жим гантелей 24 кг на 10", /Уточни/);
    await say("Жим гантелей суммарно 48 кг, 3 по 10", /2315 кг/);
    await say("Бег 20 минут, 3 км", /3 км/);
    await say("Исправь кардио на 15 минут", /15 мин/);
    await say("Удали кардио", /Удалено/);
    await say("Заверши тренировку", /Без тоннажа: 4/);
  });
  await t.test("training: no weights invented, custom movements", async () => {
    assert.equal(strength("3 по 10", "жим"), undefined);
    assert.equal(strength("60 на 0", "жим"), undefined);
    assert.equal(strength("3 по 8 по 90 кг", "жим").length, 3);
    assert.equal(exercise("упражнение пуловер 20 на 12").name, "пуловер");
    assert.equal(cardio("бег 0 минут"), undefined);
    assert.doesNotMatch(metrics(strength("12", "отжимания")), /Тоннаж:/);
  });

  await t.test(
    "training: explicit edits of completed session, no accidental reopening",
    async () => {
      await say("Тренировка #701", /2860 кг/);
      await say("Тренировка #701: удали подход #8", /Такой записи нет/);
      await say("Тренировка #701: исправь подход #1 на 65 на 8", /2900 кг/);
      await say("Тренировка #701: удали кардио #8", /Удалено/);
      await say("Тренировка #701", /завершена/);
      await say("60 на 8", /Нет активной/);
    },
  );
  await t.test(
    "training: shorthand, invalid loads, unrelated topics",
    async () => {
      assert.equal(strength("3 подхода по 8 по 90 кг", "жим").length, 3);
      assert.equal(strength("60 8", "жим"), undefined);
      await say("Начинаем тренировку спины", /Начали/);
      await say("Тяга верхнего блока 40 на 10", /400 кг/);
      await say("Съел 100 г банана", /ккал 96/);
      await say("40 на 8", /После смены темы/);
      await say("Текущая тренировка", /Подходов: 1/);
      await say("Тренировка закончена", /400 кг/);
      await say("Вес 82 кг", /Записал/);
    },
  );

  await t.test("training: comparable and incomplete volume", () => {
    const a = strength("60 на 10", "жим"),
      b = strength("50 на 10", "жим");
    assert.match(comparison(a, b), /\+100 кг/);
    assert.match(
      comparison([...a, ...strength("8", "подтягивания")], b),
      /несопоставим/,
    );
    assert.match(
      comparison([cardio("бег 30 минут")], [cardio("бег 20 минут")]),
      /\+10 мин/,
    );
    assert.equal(strength("3 подхода по 8", "подтягивания").length, 3);
  });
}
