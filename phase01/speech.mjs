import { groqKey } from "./groq.mjs";
export const whisper = "whisper-large-v3-turbo";
const max = 4 * 1024 * 1024;
export function speechClient(env, tg, reserve) {
  const key = groqKey(env);
  return async (voice) => {
    if (
      !voice.file_id ||
      !(voice.duration > 0 && voice.duration <= 90) ||
      !(voice.file_size > 0 && voice.file_size <= max)
    )
      throw Error("voice limits");
    const f = await tg("getFile", { file_id: voice.file_id });
    if (
      !/^[a-zA-Z0-9_-]+\/[\w-]+\.(oga|ogg|m4a|mp3|wav)$/.test(f.file_path) ||
      f.file_size > max
    )
      throw Error("file");
    const download = await fetch(
      "https://api.telegram.org/file/bot" +
        env.STAGING_BOT_TOKEN +
        "/" +
        f.file_path,
      { signal: AbortSignal.timeout(12000), redirect: "error" },
    );
    if (!download.ok) throw Error("download");
    let size = 0;
    const chunks = [];
    for await (const b of download.body) {
      size += b.length;
      if (size > max) throw Error("size");
      chunks.push(b);
    }
    const data = new FormData();
    const ext = f.file_path.split(".").pop();
    data.set("file", new Blob(chunks), "clip." + (ext === "oga" ? "ogg" : ext));
    data.set("model", whisper);
    data.set("language", "ru");
    data.set("temperature", "0");
    const record = await reserve();
    const r = await fetch(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      {
        method: "POST",
        body: data,
        headers: { authorization: "Bearer " + key },
        signal: AbortSignal.timeout(20000),
        redirect: "error",
      },
    );
    if (!r.ok) throw Error("speech HTTP " + r.status);
    const result = await r.json();
    await record({ input_tokens: 0, output_tokens: 0 });
    if (!result.text?.trim() || result.text.length > 900)
      throw Error("unclear");
    return result.text.trim();
  };
}
export async function speech(db, row, transcribe, route, tz = "Europe/Moscow") {
  const { bot, owner, voice, at_time: at, mid } = row;
  const q = (sql, ...args) => db.query(sql, [bot, owner, ...args]);
  const cmd = row.body.trim().toLowerCase();
  if (cmd.includes("разрешаю голос groq") && cmd !== "разрешаю голос groq") {
    return "Не могу принять скопированную инструкцию за согласие. Голосовые настройки не изменены. Если согласен, отправь отдельным сообщением только три слова: Разрешаю голос Groq.";
  }
  if (cmd === "/voice")
    return "Только синтетическая речь STAGING. Аудио до 90 с и 4 МБ передаётся Groq для распознавания. Текст остаётся в переписке. Для согласия напиши «разрешаю голос Groq», для отключения /voiceoff.";
  if (cmd === "разрешаю голос groq" || cmd === "/voiceoff") {
    const yes = cmd !== "/voiceoff";
    await q(
      "INSERT INTO fit3.speech(bot,owner,enabled) VALUES($1,$2,$3) ON CONFLICT(bot,owner) DO UPDATE SET enabled=excluded.enabled,draft=NULL,asked=NULL",
      yes,
    );
    return yes
      ? "Распознавание включено. Проверяй текст перед подтверждением."
      : "Голос отключён.";
  }
  const s = (
    await q("SELECT * FROM fit3.speech WHERE bot=$1 AND owner=$2 FOR UPDATE")
  ).rows[0];
  if (s?.draft)
    await q("UPDATE fit3.speech SET draft=NULL WHERE bot=$1 AND owner=$2");
  if (voice) {
    if (!s?.enabled) return "Нужно согласие на обработку речи. См. /voice.";
    if (
      !(
        voice.duration > 0 &&
        voice.duration <= 90 &&
        voice.file_size > 0 &&
        voice.file_size <= max
      )
    )
      return "Лимит 90 секунд и 4 МБ.";
    try {
      const text = await transcribe(voice);
      await q(
        "UPDATE fit3.speech SET draft=$3,asked=$4,expires=$5 WHERE bot=$1 AND owner=$2",
        text,
        mid,
        new Date(+at + 300000),
      );
      return (
        "Распознано: «" +
        text +
        "». Проверь числа и единицы. В течение 5 минут напиши «подтверждаю голос» или «отмена». Для исправления пришли правильный текст."
      );
    } catch (e) {
      if (e.code && /^[0-9]{5}$/.test(e.code)) throw e;
      return "Распознавание недоступно. Ничего не записано. Пришли текст.";
    }
  }
  if (cmd === "подтверждаю голос") {
    if (
      !s?.enabled ||
      !s.draft ||
      s.expires <= at ||
      !(
        await q(
          "SELECT 1 FROM fit3.inbox WHERE bot=$1 AND owner=$2 AND mid=$3 AND sent AND at_time<=$4 AND (at_time AT TIME ZONE $5)::date=($4::timestamptz AT TIME ZONE $5)::date",
          s.asked,
          at,
          tz,
        )
      ).rowCount
    )
      return "Нет актуальной расшифровки.";
    return route(s.draft);
  }
  if (s?.draft && /^(да|нет|отмена|подтверждаю)$/.test(cmd))
    return "Голосовой черновик отменён. Ничего не записано.";
}
