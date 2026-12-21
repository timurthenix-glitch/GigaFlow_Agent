import { createHmac, timingSafeEqual } from "node:crypto";
import { forbidden, unauthorized } from "./errors.ts";
import type { AuthUser } from "./types.ts";

export interface ValidateInitDataOptions {
  maxAgeSeconds?: number;
  nowMs?: number;
}

const DEFAULT_MAX_AGE_SECONDS = 24 * 60 * 60;

/**
 * Проверка Telegram WebApp initData по документации:
 * secret = HMAC_SHA256("WebAppData", bot_token), hash = HMAC_SHA256(data_check_string, secret).
 * Поля сортируются по имени, hash исключается; signature (если есть) входит в строку.
 */
export function validateInitData(
  initData: string,
  botToken: string,
  options: ValidateInitDataOptions = {},
): AuthUser {
  if (!botToken) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  }
  const raw = (initData ?? "").trim();
  if (!raw) {
    throw unauthorized("Откройте приложение через Telegram.", "AUTH_MISSING");
  }
  const params = new URLSearchParams(raw);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
    throw unauthorized("Не удалось проверить вход. Откройте приложение заново.", "AUTH_INVALID");
  }

  const entries = [...params.entries()].filter(([key]) => key !== "hash");
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHex = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  const expected = Buffer.from(expectedHex, "hex");
  const actual = Buffer.from(hash.toLowerCase(), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw unauthorized("Не удалось проверить вход. Откройте приложение заново.", "AUTH_INVALID");
  }

  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const maxAge = options.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS;
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) {
    throw unauthorized("Не удалось проверить вход. Откройте приложение заново.", "AUTH_INVALID");
  }
  if (nowSeconds - authDate > maxAge) {
    throw unauthorized(
      "Сессия устарела. Закройте и заново откройте приложение.",
      "AUTH_EXPIRED",
    );
  }
  if (authDate - nowSeconds > 300) {
    throw unauthorized("Не удалось проверить вход. Откройте приложение заново.", "AUTH_INVALID");
  }

  const rawUser = params.get("user");
  if (!rawUser) {
    throw unauthorized("Не удалось получить данные пользователя Telegram.", "AUTH_INVALID");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawUser);
  } catch {
    throw unauthorized("Не удалось получить данные пользователя Telegram.", "AUTH_INVALID");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw unauthorized("Не удалось получить данные пользователя Telegram.", "AUTH_INVALID");
  }
  const user = parsed as Record<string, unknown>;
  const id = user.id;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    throw unauthorized("Не удалось получить данные пользователя Telegram.", "AUTH_INVALID");
  }
  const firstName = typeof user.first_name === "string" ? user.first_name.slice(0, 100) : "";
  const result: AuthUser = {
    id,
    firstName: firstName || "друг",
  };
  if (typeof user.last_name === "string" && user.last_name) result.lastName = user.last_name.slice(0, 100);
  if (typeof user.username === "string" && user.username) result.username = user.username.slice(0, 100);
  if (typeof user.language_code === "string" && user.language_code) {
    result.languageCode = user.language_code.slice(0, 16);
  }
  if (typeof user.photo_url === "string" && /^https:\/\//.test(user.photo_url)) {
    result.photoUrl = user.photo_url.slice(0, 1000);
  }
  return result;
}

export interface BuildInitDataOptions {
  authDate?: number;
  queryId?: string;
  extra?: Record<string, string>;
}

/** Собирает подписанный initData. Нужен для тестов и серверных smoke-проверок. */
export function buildInitData(
  botToken: string,
  user: Record<string, unknown>,
  options: BuildInitDataOptions = {},
): string {
  const params = new URLSearchParams();
  params.set("query_id", options.queryId ?? "AAHdF6IQAAAAAN0XohDhrOrc");
  params.set("user", JSON.stringify({ id: user.id, first_name: user.first_name ?? "Тест", ...user }));
  params.set("auth_date", String(options.authDate ?? Math.floor(Date.now() / 1000)));
  for (const [key, value] of Object.entries(options.extra ?? {})) params.set(key, value);
  const entries = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = entries.map(([key, value]) => `${key}=${value}`).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

export function parseAllowedUserIds(raw: string | undefined): Set<number> {
  const ids = new Set<number>();
  for (const part of (raw ?? "").split(",")) {
    const value = Number(part.trim());
    if (Number.isSafeInteger(value) && value > 0) ids.add(value);
  }
  return ids;
}

export function assertUserAllowed(user: AuthUser, allowedIds: ReadonlySet<number>): void {
  if (allowedIds.size > 0 && !allowedIds.has(user.id)) {
    throw forbidden("Приложение доступно только пользователям GigaFlow.", "NOT_ALLOWED");
  }
}
