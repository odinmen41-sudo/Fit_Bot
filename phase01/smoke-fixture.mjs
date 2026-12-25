// Loaded only by the child process in test.mjs. No external traffic.
import assert from "node:assert/strict";
let delivered = false;
globalThis.fetch = async (url, options) => {
  const method = String(url).split("/").at(-1);
  const args = JSON.parse(options.body);
  const id = Number(process.env.SMOKE_ID);
  let result;
  switch (method) {
    case "getMe":
      result = { id: 2, username: "test" };
      break;
    case "getWebhookInfo":
      result = { url: "" };
      break;
    case "getUpdates":
      if (delivered) {
        assert.equal(args.offset, id + 1);
        process.exit(0);
      }
      result = [
        {
          update_id: id,
          message: {
            date: 1798000000,
            message_id: id,
            chat: { type: "private", id: 7 },
            from: { id: 7 },
            text: id === 1 ? "Сегодня 82,7 кг" : "История веса",
          },
        },
      ];
      break;
    case "sendMessage":
      assert.match(
        args.text,
        id === 1 ? /Записал.*82,7 кг/ : /^\d{2}\.\d{2}\.\d{4} — 82,7 кг$/,
      );
      delivered = true;
      result = {};
      break;
    default:
      process.exit(2);
  }
  return Response.json({ ok: true, result });
};
