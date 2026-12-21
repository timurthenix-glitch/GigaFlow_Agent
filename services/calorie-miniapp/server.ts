#!/usr/bin/env node
/**
 * GigaFlow · Дневник питания — HTTP-сервис Telegram Mini App.
 *
 * Запуск: node services/calorie-miniapp/server.ts (Node 24, TypeScript без сборки).
 * Переменные окружения: TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USER_IDS,
 * GIGACHAT_API_KEY, GIGACHAT_MODEL (или GIGACHAT_VISION_MODEL), NODE_EXTRA_CA_CERTS,
 * CALORIE_MINIAPP_DATA_DIR (по умолчанию data/calorie-miniapp), MINIAPP_PORT (8731),
 * MINIAPP_HOST (127.0.0.1), MINIAPP_BASE_PATH (/miniapp), ASSISTANT_TIMEZONE.
 */
import path from "node:path";
import { parseAllowedUserIds } from "./lib/auth.ts";
import { createAppServer } from "./lib/http-app.ts";
import { ProductService } from "./lib/products.ts";
import { SharedProductCatalog } from "./lib/shared-products.ts";
import { JsonStore } from "./lib/store.ts";
import { recognizeFood, type RecognitionResult } from "./lib/vision.ts";

function positiveInteger(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function main(): void {
  const repoRoot = path.resolve(import.meta.dirname, "../..");
  const publicDir = path.resolve(import.meta.dirname, "public");
  const dataDir = (process.env.CALORIE_MINIAPP_DATA_DIR ?? "").trim() || path.join(repoRoot, "data", "calorie-miniapp");
  const host = (process.env.MINIAPP_HOST ?? "").trim() || "127.0.0.1";
  const port = positiveInteger(process.env.MINIAPP_PORT, 8731);
  const botToken = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  if (!botToken) {
    console.error("[calorie-miniapp] TELEGRAM_BOT_TOKEN is required");
    process.exit(1);
  }
  const log = (message: string): void => {
    console.warn(message);
  };
  const store = new JsonStore(dataDir);
  const sharedProducts = new SharedProductCatalog(
    path.join(dataDir, "shared-products.json"),
  );
  const products = new ProductService({ log, sharedCatalog: sharedProducts });
  let visionTail: Promise<void> = Promise.resolve();
  const recognize = (input: { image: unknown; hint?: unknown; userId: number }): Promise<RecognitionResult> => {
    const run = visionTail.then(
      () => recognizeFood({ image: input.image, hint: input.hint }, { log }),
      () => recognizeFood({ image: input.image, hint: input.hint }, { log }),
    );
    visionTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
  const server = createAppServer({
    store,
    publicDir,
    botToken,
    allowedIds: parseAllowedUserIds(process.env.TELEGRAM_ALLOWED_USER_IDS),
    lookupBarcode: (code, custom) => products.lookup(code, custom),
    rememberBarcodeProduct: async (code, product) => {
      await sharedProducts.remember(code, product);
      products.invalidate(code);
    },
    recognize,
    basePath: process.env.MINIAPP_BASE_PATH,
    timeZone: (process.env.ASSISTANT_TIMEZONE ?? "").trim() || "Europe/Moscow",
    log,
    recognitionHourlyLimit: positiveInteger(process.env.MINIAPP_RECOGNITION_HOURLY_LIMIT, 15),
  });
  server.on("error", (error) => {
    console.error(`[calorie-miniapp] server error: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.log(`[calorie-miniapp] listening on http://${host}:${port}${(process.env.MINIAPP_BASE_PATH ?? "/miniapp").replace(/\/+$/, "")}/`);
    console.log(`[calorie-miniapp] data: ${dataDir}`);
  });
  const shutdown = (signal: string): void => {
    console.log(`[calorie-miniapp] ${signal}, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main();
