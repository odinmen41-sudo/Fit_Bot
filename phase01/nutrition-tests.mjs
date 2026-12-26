import assert from "node:assert/strict";
export async function nutritionTests(t, send, reboot) {
  await t.test(
    "nutrition: clarification across PG restart, duplicate, goal, revision, week",
    async () => {
      assert.match(await send(501, "Съел 250 граммов овсянки"), /на воде/);
      await reboot();
      assert.match(await send(502, "На молоке"), /ккал 255/);
      await send(502, "На молоке");
      assert.match(
        await send(503, "Ещё 200 граммов грудки и 150 граммов риса"),
        /ккал 448/,
      );
      assert.match(
        await send(504, "Сколько сегодня КБЖУ?"),
        /ккал 703 · Б 70.9 г · Ж 14.6 г · У 73.85 г/,
      );
      assert.match(await send(505, "Исправь рис на 200 граммов"), /ккал 506/);
      assert.match(
        await send(506, "Сколько осталось до моей цели?"),
        /не задана/,
      );
      assert.match(await send(507, "Цель КБЖУ 2200 120 80 250"), /сохранена/);
      assert.match(
        await send(508, "Сколько осталось до моей цели?"),
        /ккал 1439/,
      );
      await reboot();
      assert.match(await send(509, "Покажи питание за неделю"), /ккал 761/);
      assert.match(await send(510, "Удали рис"), /Удалено/);
      assert.match(await send(511, "Питание сегодня"), /ккал 529/);
    },
  );
  await t.test(
    "nutrition: recipe yields, immutable versions, units, fat and partial data",
    async () => {
      assert.match(await send(512, "Продукт сок: 100 мл; 45 0 0 11"), /v1/);
      assert.match(
        await send(
          513,
          "Рецепт смесь: 100 г сухого риса, 200 г грудки; выход 600 г",
        ),
        /v1/,
      );
      assert.match(await send(514, "Съел 300 г смесь"), /ккал 309/);
      assert.match(
        await send(515, "Рецепт смесь: 100 г сухого риса; выход 400 г"),
        /v2/,
      );
      assert.match(await send(516, "Питание сегодня"), /ккал 838/);
      assert.match(await send(517, "Выпил сок 200 мл"), /ккал 90/);
      assert.match(await send(518, "Съел 100 г молока 2,5%"), /ккал 52/);
      assert.match(await send(519, "Выпил 100 мл молока 2,5%"), /ккал \?/);
      assert.match(await send(520, "Съел 100 г молока 3,2%"), /Неполные/);
      assert.match(
        await send(521, "Сколько осталось до моей цели?"),
        /ккал \?/,
      );
    },
  );
  await t.test(
    "nutrition: six positions, no phantom grams, no plan, water and repeated clarification",
    async () => {
      const s = await send(
        522,
        "Съел бутерброд с индейкой и сыром 15% — 200 г, 2 яйца, 1 помидор, суп 250 г, свекла 150 г, компот 150 мл",
      );
      assert.match(s, /15%.*200 г/);
      assert.equal(s.split("\nОценка")[0].split("\n").length, 7);
      assert.match(await send(523, "Съел овсянку"), /Сколько/);
      assert.match(await send(524, "250 граммов"), /на воде/);
      assert.match(await send(525, "На воде"), /ккал 220/);
      assert.match(await send(526, "Измени на 300 г"), /ккал 264/);
      assert.doesNotMatch(
        await send(527, "Завтра съем 400 г риса"),
        /Записано/,
      );
    },
  );

  await t.test(
    "nutrition: duplicate by content, explicit extra portion, servings and goal order",
    async () => {
      assert.match(await send(528, "Съел 100 г банана"), /ккал 96/);
      assert.match(await send(529, "Съел 100 г банана"), /уже записана/);
      assert.match(await send(530, "Ещё 100 г банана"), /ккал 96/);
      assert.match(await send(531, "Продукт батончик: 1 шт; 132 3 4 21"), /v1/);
      assert.match(await send(532, "Съел батончик 2 шт"), /ккал 264/);
      assert.match(await send(533, "Цель КБЖУ?"), /2200 \/ 120 \/ 80 \/ 250/);
      assert.match(await send(534, "Съел 100 г творога"), /жирность/);
      assert.match(await send(535, "5%"), /ккал 121/);
      assert.match(await send(536, "Вчера съел 100 г риса"), /ккал 116/);
      assert.match(await send(537, "Питание за неделю"), /дней с записями 2/);
    },
  );
}
