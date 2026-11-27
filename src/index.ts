import { GrammyError } from "grammy";
import { startServer } from "./server";

startServer().catch((error: unknown) => {
  const reason = error instanceof GrammyError
    ? `Telegram ${error.method}: HTTP ${error.error_code}`
    : error instanceof Error ? error.name : "unknown error";
  console.error(`auto-doc startup failed: ${reason}`);
  process.exit(1);
});
