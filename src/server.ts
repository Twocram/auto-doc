import { webhookCallback } from "grammy";
import { createBot } from "./bot";
import { config } from "./config";
import { generateForRow } from "./pipeline";

export async function startServer(): Promise<void> {
  const bot = createBot();

  await bot.api.setMyCommands([
    { command: "new", description: "Сформировать документ" },
    { command: "generate", description: "Перегенерировать документ по номеру строки" },
    { command: "cancel", description: "Выйти из создания договора" },
    { command: "start", description: "Список команд и кнопка создания" },
  ]);
  const handleUpdate = config.publicUrl ? webhookCallback(bot, "std/http") : null;
  let ready = false;
  if (!handleUpdate) {
    bot.catch(({ ctx, error }) => {
      console.error(`Telegram update ${ctx.update.update_id} failed (${error instanceof Error ? error.name : "unknown error"})`);
    });
    bot.api.config.use(async (send, method, payload, signal) => {
      const response = await send(method, payload, signal);
      if (method === "getUpdates") ready = response.ok;
      return response;
    });
  }

  Bun.serve({
    hostname: config.httpHost,
    port: config.port,
    async fetch(req) {
      const url = new URL(req.url);

      if (url.pathname === "/health") {
        return Response.json({ ok: ready }, { status: ready ? 200 : 503 });
      }

      if (url.pathname === "/generate" && req.method === "POST") {
        const body: unknown = await req.json().catch(() => null);
        if (!body || typeof body !== "object" || !("row" in body)) {
          return Response.json({ error: "Ожидается { row: number }" }, { status: 400 });
        }
        const row = Number(body.row);
        if (!Number.isInteger(row) || row < 2) {
          return Response.json({ error: "row должен быть целым числом >= 2" }, { status: 400 });
        }
        const result = await generateForRow(row);
        return "error" in result
          ? Response.json(result, { status: 422 })
          : Response.json(result);
      }

      if (url.pathname === "/telegram/webhook" && req.method === "POST" && handleUpdate) {
        return handleUpdate(req);
      }

      return new Response("Not found", { status: 404 });
    },
  });

  console.log(`HTTP server on ${config.httpHost}:${config.port}`);

  if (config.publicUrl) {
    await bot.api.setWebhook(`${config.publicUrl}/telegram/webhook`);
    ready = true;
    console.log("Telegram bot: webhook registered");
  } else {
    await bot.start({ timeout: 15, onStart: () => console.log("Telegram bot: long polling") });
  }
}
