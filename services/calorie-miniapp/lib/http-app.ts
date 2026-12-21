import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { assertUserAllowed, validateInitData } from "./auth.ts";
import { COMMON_FOODS } from "./common-foods.ts";
import { HttpError, badRequest, notFound } from "./errors.ts";
import {
  addDays,
  calculateTargets,
  sanitizeComponents,
  sanitizeDate,
  sanitizeName,
  scalePer100,
  sumTotals,
  todayInTimeZone,
  validateGrams,
  validateMealType,
  validatePer100,
  validateProfileInput,
} from "./nutrition.ts";
import { normalizeBarcode } from "./products.ts";
import { cleanInline } from "./text.ts";
import type { JsonStore } from "./store.ts";
import {
  ENTRY_SOURCES,
  type AuthUser,
  type CommonFood,
  type DayStats,
  type DayView,
  type DiaryEntry,
  type EntryComponent,
  type EntrySource,
  type ProductLookup,
  type Profile,
  type StoredProduct,
  type UserRecord,
} from "./types.ts";
import { fallbackEmoji, type RecognitionResult } from "./vision.ts";

export interface AppOptions {
  store: JsonStore;
  publicDir: string;
  botToken: string;
  allowedIds?: ReadonlySet<number>;
  lookupBarcode: (
    code: unknown,
    customProducts: Readonly<Record<string, StoredProduct>>,
  ) => Promise<ProductLookup>;
  /** Запоминает ручную карточку со штрихкодом для всех пользователей. */
  rememberBarcodeProduct?: (
    code: string,
    product: StoredProduct,
  ) => Promise<void>;
  recognize: (input: {
    image: unknown;
    hint?: unknown;
    userId: number;
  }) => Promise<RecognitionResult>;
  basePath?: string;
  maxAuthAgeSeconds?: number;
  now?: () => Date;
  timeZone?: string;
  log?: (message: string) => void;
  recognitionHourlyLimit?: number;
  maxBodyBytes?: number;
  commonFoods?: readonly CommonFood[];
}

const JSON_BODY_LIMIT = 64 * 1024;
const DEFAULT_MAX_BODY_BYTES = 9_500_000;
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function normalizeBasePath(value: string | undefined): string {
  const raw = (value ?? "/miniapp").trim();
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  return withSlash.length > 1 ? withSlash.replace(/\/+$/, "") : "/miniapp";
}

function securityHeaders(): Record<string, string> {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  };
}

function htmlCsp(): string {
  return [
    "default-src 'self'",
    "script-src 'self' https://telegram.org",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://images.openfoodfacts.org https://*.openfoodfacts.org",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org https://telegram.org",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
}

function dishNameKey(value: string): string {
  return value
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function savedFoodsFrom(data: UserRecord): CommonFood[] {
  return Object.values(data.customProducts)
    .filter((product) => product.code.startsWith("manual:"))
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
    .slice(0, 30)
    .map((product) => ({
      id: product.code,
      name: product.name,
      emoji: fallbackEmoji(product.name),
      defaultGrams: product.defaultGrams ?? 100,
      per100: product.per100,
    }));
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...securityHeaders(),
  });
  res.end(body);
}

function sendError(
  res: ServerResponse,
  error: unknown,
  log: (message: string) => void,
): void {
  if (error instanceof HttpError) {
    if (res.headersSent) {
      res.end();
      return;
    }
    sendJson(res, error.status, {
      error: { code: error.code, message: error.message },
    });
    return;
  }
  log(
    `[calorie-miniapp] unexpected error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
  );
  if (res.headersSent) {
    res.end();
    return;
  }
  sendJson(res, 500, {
    error: {
      code: "INTERNAL",
      message: "Что-то пошло не так. Попробуйте ещё раз.",
    },
  });
}

function headerValue(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function extractInitData(req: IncomingMessage): string {
  const header = headerValue(req, "x-telegram-init-data");
  if (header) return header;
  const authorization = headerValue(req, "authorization");
  if (/^tma\s+/i.test(authorization))
    return authorization.replace(/^tma\s+/i, "");
  return "";
}

async function readJsonBody(
  req: IncomingMessage,
  limit: number,
): Promise<unknown> {
  const declared = Number(headerValue(req, "content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    throw new HttpError(413, "TOO_LARGE", "Слишком большой запрос.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > limit)
      throw new HttpError(413, "TOO_LARGE", "Слишком большой запрос.");
    chunks.push(buffer);
  }
  if (size === 0) throw badRequest("Пустой запрос.");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw badRequest("Некорректный JSON в запросе.");
  }
}

function asObject(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw badRequest(message);
  }
  return value as Record<string, unknown>;
}

function optionalText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = cleanInline(value).slice(0, max);
  return cleaned || undefined;
}

function sanitizeEmoji(value: unknown, name: string): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      trimmed.length > 0 &&
      trimmed.length <= 12 &&
      /\p{Extended_Pictographic}/u.test(trimmed)
    ) {
      return trimmed;
    }
  }
  return fallbackEmoji(name);
}

function buildDayView(data: Pick<UserRecord, "days">, date: string): DayView {
  const entries = structuredClone(data.days[date] ?? []);
  entries.sort((a, b) =>
    a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
  );
  return {
    date,
    entries,
    totals: sumTotals(entries.map((entry) => entry.totals)),
  };
}

/**
 * HTTP-обработчик мини-приложения. Вынесен в отдельный модуль, чтобы интеграционные
 * тесты могли поднять сервер на эфемерном порту с фейковыми распознаванием и каталогом.
 */
export function createAppServer(options: AppOptions): Server {
  const store = options.store;
  const publicDir = path.resolve(options.publicDir);
  const basePath = normalizeBasePath(options.basePath);
  const now = options.now ?? (() => new Date());
  const timeZone = options.timeZone ?? "Europe/Moscow";
  const log = options.log ?? (() => undefined);
  const allowedIds = options.allowedIds ?? new Set<number>();
  const commonFoods = options.commonFoods ?? COMMON_FOODS;
  const recognitionLimit = options.recognitionHourlyLimit ?? 15;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const recognitionCalls = new Map<number, number[]>();

  function today(): string {
    return todayInTimeZone(timeZone, now());
  }

  function authenticate(req: IncomingMessage): AuthUser {
    if (!options.botToken) {
      throw new HttpError(
        503,
        "NOT_CONFIGURED",
        "Приложение пока не настроено на сервере.",
      );
    }
    const user = validateInitData(extractInitData(req), options.botToken, {
      maxAgeSeconds: options.maxAuthAgeSeconds,
      nowMs: now().getTime(),
    });
    assertUserAllowed(user, allowedIds);
    return user;
  }

  function profileTargets(profile: Profile | null) {
    return profile ? calculateTargets(profile) : null;
  }

  async function handleApi(
    req: IncomingMessage,
    res: ServerResponse,
    method: string,
    pathname: string,
    url: URL,
  ): Promise<void> {
    if (method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "calorie-miniapp",
        version: "1.0.0",
      });
      return;
    }
    const user = authenticate(req);

    if (method === "GET" && pathname === "/api/bootstrap") {
      const date = sanitizeDate(url.searchParams.get("date"), today());
      const payload = await store.read(user.id, (data) => ({
        user,
        profile: data.profile,
        targets: profileTargets(data.profile),
        day: buildDayView(data, date),
        commonFoods: [...commonFoods],
        savedFoods: savedFoodsFrom(data),
      }));
      sendJson(res, 200, payload);
      return;
    }

    if (method === "GET" && pathname === "/api/diary") {
      const date = sanitizeDate(url.searchParams.get("date"), today());
      const payload = await store.read(user.id, (data) => ({
        ...buildDayView(data, date),
        targets: profileTargets(data.profile),
      }));
      sendJson(res, 200, payload);
      return;
    }

    if (method === "PUT" && pathname === "/api/profile") {
      const input = validateProfileInput(
        await readJsonBody(req, JSON_BODY_LIMIT),
      );
      const iso = now().toISOString();
      const result = await store.transact(user.id, (draft) => {
        const profile: Profile = {
          ...input,
          createdAt: draft.profile?.createdAt ?? iso,
          updatedAt: iso,
        };
        draft.profile = profile;
        return { profile, targets: calculateTargets(profile) };
      });
      sendJson(res, 200, result);
      return;
    }

    if (method === "POST" && pathname === "/api/diary/entries") {
      const body = asObject(
        await readJsonBody(req, JSON_BODY_LIMIT),
        "Заполните данные о приёме пищи.",
      );
      const date = sanitizeDate(body.date, today());
      const type = validateMealType(body.type);
      const name = sanitizeName(body.name);
      const grams = validateGrams(body.grams);
      const per100 = validatePer100(body.per100);
      if (
        typeof body.source !== "string" ||
        !ENTRY_SOURCES.includes(body.source as EntrySource)
      ) {
        throw badRequest("Неизвестный источник записи.");
      }
      const source = body.source as EntrySource;
      const brand = optionalText(body.brand, 100);
      const barcodeRaw =
        typeof body.barcode === "string" ? body.barcode.trim() : "";
      const barcode = barcodeRaw ? normalizeBarcode(barcodeRaw) : undefined;
      const emoji = sanitizeEmoji(body.emoji, name);
      const components: EntryComponent[] | undefined = sanitizeComponents(
        body.components,
      );
      const iso = now().toISOString();
      const entry: DiaryEntry = {
        id: randomUUID(),
        type,
        name,
        emoji,
        source,
        grams,
        per100,
        totals: scalePer100(per100, grams),
        createdAt: iso,
      };
      if (brand) entry.brand = brand;
      if (barcode) entry.barcode = barcode;
      if (components) entry.components = components;
      const result = await store.transact(user.id, (draft) => {
        (draft.days[date] ??= []).push(entry);
        return { entry, day: buildDayView(draft, date) };
      });
      sendJson(res, 201, result);
      return;
    }

    if (method === "PATCH" && pathname === "/api/diary/entries") {
      const body = asObject(
        await readJsonBody(req, JSON_BODY_LIMIT),
        "Заполните данные записи.",
      );
      const date = sanitizeDate(body.date, today());
      const id = typeof body.id === "string" ? body.id : "";
      if (!id) throw badRequest("Не указана запись.");
      const result = await store.transact(user.id, (draft) => {
        const entry = (draft.days[date] ?? []).find((item) => item.id === id);
        if (!entry) throw notFound("Запись не найдена.", "ENTRY_NOT_FOUND");
        if (body.type !== undefined) entry.type = validateMealType(body.type);
        if (body.grams !== undefined) entry.grams = validateGrams(body.grams);
        if (body.name !== undefined) entry.name = sanitizeName(body.name);
        if (body.emoji !== undefined)
          entry.emoji = sanitizeEmoji(body.emoji, entry.name);
        entry.totals = scalePer100(entry.per100, entry.grams);
        entry.updatedAt = now().toISOString();
        return { entry, day: buildDayView(draft, date) };
      });
      sendJson(res, 200, result);
      return;
    }

    if (method === "DELETE" && pathname === "/api/diary/entries") {
      const date = sanitizeDate(url.searchParams.get("date"), today());
      const id = url.searchParams.get("id") ?? "";
      if (!id) throw badRequest("Не указана запись.");
      const result = await store.transact(user.id, (draft) => {
        const list = draft.days[date] ?? [];
        const index = list.findIndex((item) => item.id === id);
        if (index < 0) throw notFound("Запись не найдена.", "ENTRY_NOT_FOUND");
        list.splice(index, 1);
        if (list.length === 0) delete draft.days[date];
        else draft.days[date] = list;
        return { day: buildDayView(draft, date) };
      });
      sendJson(res, 200, result);
      return;
    }

    if (method === "GET" && pathname === "/api/stats") {
      const end = sanitizeDate(url.searchParams.get("end"), today());
      const daysRaw = Number(url.searchParams.get("days") ?? "14");
      const daysCount =
        Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= 60
          ? daysRaw
          : 14;
      const start = addDays(end, -(daysCount - 1));
      const dates: string[] = [];
      for (let index = 0; index < daysCount; index += 1)
        dates.push(addDays(start, index));
      const payload = await store.read(user.id, (data) => {
        const days: DayStats[] = dates.map((date) => {
          const entries = data.days[date] ?? [];
          const totals = sumTotals(entries.map((entry) => entry.totals));
          return { date, ...totals, count: entries.length };
        });
        return {
          days,
          targets: profileTargets(data.profile),
          profileComplete: data.profile !== null,
        };
      });
      sendJson(res, 200, payload);
      return;
    }

    const barcodeMatch = /^\/api\/products\/barcode\/([^/]+)$/.exec(pathname);
    if (method === "GET" && barcodeMatch) {
      let code: string;
      try {
        code = decodeURIComponent(barcodeMatch[1]);
      } catch {
        throw badRequest("Некорректный штрихкод.", "BAD_BARCODE");
      }
      const custom = await store.read(user.id, (data) => data.customProducts);
      const product = await options.lookupBarcode(code, custom);
      sendJson(res, 200, product);
      return;
    }

    if (method === "POST" && pathname === "/api/products/custom") {
      const body = asObject(
        await readJsonBody(req, JSON_BODY_LIMIT),
        "Заполните данные продукта.",
      );
      const name = sanitizeName(body.name);
      const per100 = validatePer100(body.per100);
      const brand = optionalText(body.brand, 100);
      const defaultGrams =
        body.defaultGrams === undefined || body.defaultGrams === null
          ? undefined
          : validateGrams(body.defaultGrams);
      const barcodeRaw =
        typeof body.barcode === "string" ? body.barcode.trim() : "";
      const barcode = barcodeRaw ? normalizeBarcode(barcodeRaw) : "";
      const iso = now().toISOString();
      const result = await store.transact(user.id, (draft) => {
        let code = barcode;
        if (!code) {
          const key = dishNameKey(name);
          const existingManual = Object.values(draft.customProducts).find(
            (item) =>
              item.code.startsWith("manual:") && dishNameKey(item.name) === key,
          );
          code = existingManual?.code ?? `manual:${randomUUID()}`;
        }
        const existing = draft.customProducts[code];
        const product: StoredProduct = {
          code,
          name,
          per100,
          createdAt: existing?.createdAt ?? iso,
          updatedAt: iso,
        };
        if (brand) product.brand = brand;
        if (defaultGrams !== undefined) product.defaultGrams = defaultGrams;
        else if (existing?.defaultGrams !== undefined)
          product.defaultGrams = existing.defaultGrams;
        if (existing?.imageUrl) product.imageUrl = existing.imageUrl;
        draft.customProducts[code] = product;
        return { product };
      });
      if (barcode && options.rememberBarcodeProduct) {
        try {
          await options.rememberBarcodeProduct(barcode, result.product);
        } catch (error) {
          options.log?.(
            `[calorie-miniapp] не удалось обновить общий каталог: ${(error as Error).message}`,
          );
        }
      }
      sendJson(res, 201, result);
      return;
    }

    if (method === "POST" && pathname === "/api/recognize") {
      const body = asObject(
        await readJsonBody(req, maxBodyBytes),
        "Добавьте фотографию блюда.",
      );
      if (typeof body.image !== "string" || body.image.length < 64) {
        throw new HttpError(
          400,
          "PHOTO_REQUIRED",
          "Добавьте фотографию блюда.",
        );
      }
      const nowMs = now().getTime();
      const recent = (recognitionCalls.get(user.id) ?? []).filter(
        (at) => nowMs - at < 3_600_000,
      );
      if (recent.length >= recognitionLimit) {
        throw new HttpError(
          429,
          "RECOGNITION_RATE_LIMIT",
          "Слишком много фото за час. Дайте сервису немного отдохнуть или добавьте блюдо вручную.",
        );
      }
      recent.push(nowMs);
      recognitionCalls.set(user.id, recent);
      const result = await options.recognize({
        image: body.image,
        hint: body.hint,
        userId: user.id,
      });
      sendJson(res, 200, result);
      return;
    }

    throw new HttpError(404, "NOT_FOUND", "Такого метода API нет.");
  }

  async function serveStatic(
    req: IncomingMessage,
    res: ServerResponse,
    method: string,
    pathname: string,
  ): Promise<void> {
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD", ...securityHeaders() });
      res.end();
      return;
    }
    if (pathname === basePath) {
      res.writeHead(302, {
        Location: `${basePath}/${new URL(req.url ?? "/", "http://localhost").search}`,
        ...securityHeaders(),
      });
      res.end();
      return;
    }
    let relative: string;
    try {
      relative = decodeURIComponent(pathname.slice(basePath.length));
    } catch {
      throw badRequest("Некорректный путь.");
    }
    if (relative === "" || relative === "/") relative = "/index.html";
    if (
      relative.includes("\0") ||
      relative.split("/").some((part) => part.startsWith(".") && part !== ".")
    ) {
      throw notFound("Страница не найдена.");
    }
    const file = path.resolve(publicDir, `.${relative}`);
    const rel = path.relative(publicDir, file);
    if (rel.startsWith("..") || path.isAbsolute(rel))
      throw notFound("Страница не найдена.");
    let info;
    try {
      info = await stat(file);
    } catch {
      throw notFound("Страница не найдена.");
    }
    if (!info.isFile()) throw notFound("Страница не найдена.");
    const ext = path.extname(file).toLowerCase();
    const headers: Record<string, string | number> = {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Content-Length": info.size,
      ...securityHeaders(),
    };
    if (ext === ".html") {
      headers["Content-Security-Policy"] = htmlCsp();
      headers["Cache-Control"] = "no-cache";
    } else if (ext === ".js" || ext === ".css") {
      headers["Cache-Control"] = "no-cache";
    } else {
      headers["Cache-Control"] = "public, max-age=86400";
    }
    res.writeHead(200, headers);
    if (method === "HEAD") {
      res.end();
      return;
    }
    res.end(await readFile(file));
  }

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    } catch {
      throw badRequest("Некорректный адрес.");
    }
    const pathname = url.pathname;
    if (pathname === basePath || pathname.startsWith(`${basePath}/`)) {
      const inside = pathname.slice(basePath.length) || "/";
      if (inside === "/api" || inside.startsWith("/api/")) {
        await handleApi(req, res, method, inside, url);
        return;
      }
      await serveStatic(req, res, method, pathname);
      return;
    }
    if (pathname === "/healthz") {
      sendJson(res, 200, { ok: true });
      return;
    }
    throw notFound("Страница не найдена.");
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      if (!(error instanceof HttpError)) sendError(res, error, log);
      else if (res.headersSent) res.end();
      else
        sendJson(res, error.status, {
          error: { code: error.code, message: error.message },
        });
    });
  });
  server.requestTimeout = 130_000;
  server.headersTimeout = 25_000;
  server.keepAliveTimeout = 65_000;
  return server;
}
