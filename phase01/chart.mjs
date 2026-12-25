import { Resvg } from "@resvg/resvg-js";

export function plot(rows, days) {
  const values = rows.map((r) => r.grams).filter((g) => g != null);
  const min = Math.min(...values),
    max = Math.max(...values);
  const span = Math.max(1000, max - min),
    mid = (min + max) / 2;
  const x = (i) => 98 + (725 * i) / (days - 1),
    y = (g) => 266 - ((g - mid) * 248) / span;
  const kg = (g) => String(+(g / 1000).toFixed(3)).replace(".", ",");
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="510"><rect width="900" height="510" fill="#f3f8f8"/><g font-family="sans-serif" fill="#133746">';
  function label(x, y, s, size = 21, anchor = "start") {
    svg +=
      '<text x="' +
      x +
      '" y="' +
      y +
      '" font-size="' +
      size +
      '" text-anchor="' +
      anchor +
      '">' +
      s +
      "</text>";
  }
  label(40, 56, "Вес за " + days + " дней", 36);
  const actual = rows.filter((r) => r.grams != null);
  label(
    852,
    55,
    "Последний замер   " + kg(actual.at(-1).grams) + " кг",
    24,
    "end",
  );
  for (const g of [mid + span / 2, mid, mid - span / 2]) {
    svg += '<path d="M98 ' + y(g) + ' h725" stroke="#bfd3d5"/>';
    label(85, y(g) + 7, kg(g), 18, "end");
  }
  rows.forEach((r, i) => {
    if (i === 0 || i === days - 1 || i === Math.floor(days / 2))
      label(x(i), 436, r.day, 21, "middle");
    if (r.grams == null) return;
    if (rows[i - 1]?.grams != null)
      svg +=
        '<path d="M' +
        x(i - 1) +
        " " +
        y(rows[i - 1].grams) +
        " L" +
        x(i) +
        " " +
        y(r.grams) +
        '" stroke="#11796d" stroke-width="4"/>';
    svg +=
      '<circle cx="' +
      x(i) +
      '" cy="' +
      y(r.grams) +
      '" r="' +
      (days > 30 ? 4 : 7) +
      '" fill="#11796d"/>';
    if (days === 7 || actual.length === 1)
      label(x(i), y(r.grams) - 17, kg(r.grams), 20, "middle");
  });
  label(40, 485, "кг  ·  Последнее измерение дня  ·  Пропуски без замеров", 20);
  return new Resvg(svg + "</g></svg>", {
    font: {
      sansSerifFamily: process.platform === "darwin" ? "Arial" : "DejaVu Sans",
    },
  })
    .render()
    .asPng();
}

export async function graph(db, row, tz) {
  const n = Number(
    row.body.match(/\d+/)?.[0] || (/недел/i.test(row.body) ? 7 : 30),
  );
  if (![7, 30, 90].includes(n))
    return { reply: "Выбери график за 7, 30 или 90 дней." };
  const { rows } = await db.query(
    `WITH dates AS (
    SELECT ($3::timestamptz AT TIME ZONE $4)::date-i AS d FROM generate_series(0,$5::int-1) i)
    SELECT to_char(d,'DD.MM') AS day,v.grams FROM dates LEFT JOIN LATERAL (
      SELECT grams FROM fit3.measurements WHERE bot=$1 AND owner=$2 AND NOT deleted
      AND measured >= d::timestamp AT TIME ZONE $4 AND measured < (d+1)::timestamp AT TIME ZONE $4
      AND measured<=$3 ORDER BY measured DESC,mid DESC LIMIT 1
    ) v ON true ORDER BY d`,
    [row.bot, row.owner, row.at_time, tz, n],
  );
  if (!rows.some((r) => r.grams))
    return { reply: "За выбранный период измерений пока нет." };
  return { reply: "Вес за " + n + " дней", photo: plot(rows, n) };
}
