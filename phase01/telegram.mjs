export function transport(token, request = fetch) {
  return async (method, params = {}) => {
    const photo = method === "sendPhoto";
    const body = photo ? new FormData() : JSON.stringify(params);
    if (photo) {
      body.set("chat_id", String(params.chat_id));
      body.set(
        "photo",
        new Blob([params.photo], { type: "image/png" }),
        "weight.png",
      );
      body.set("caption", params.caption);
    }
    let response, data;
    try {
      response = await request(
        "https://api.telegram.org/bot" + token + "/" + method,
        {
          method: "POST",
          headers: photo ? {} : { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.timeout(35000),
          redirect: "error",
        },
      );
      data = await response.json();
    } catch {
      throw Object.assign(Error("Telegram connection"), { telegram: true });
    }
    if (!response.ok || !data.ok) {
      const status = data.error_code || response.status;
      throw Object.assign(Error("Telegram error"), {
        telegram: true,
        status,
        permanent: [400, 403].includes(status),
        retryAfter: Math.max(0, Number(data.parameters?.retry_after) || 0),
      });
    }
    return data.result;
  };
}
