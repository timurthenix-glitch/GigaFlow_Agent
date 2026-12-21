// Клубные дневные лимиты на пользователя: сообщения и токены. Владелец (первый ID
// allowlist или TELEGRAM_OWNER_ID) — без лимитов; 0 в переменной выключает лимит;
// TELEGRAM_SHARED_VAULT=1 (общий vault, клуб выключен) тоже всё пропускает.
//
// Счётчик сообщений живёт в data/usage-limits.json (одна дата + счётчики); токены за
// сегодня считаются из data/usage.jsonl по полю user (пишет agent/hooks/usage.ts).
// День — в ASSISTANT_TIMEZONE, тем же правилом, каким датирован дневной файл.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dataDir } from "./data-dir.ts";
import { localStamp } from "./vault-daily.ts";
import { clubEnabled, isOwnerTelegramUser } from "./vault-user.ts";

export const DEFAULT_MESSAGE_LIMIT = 100;
export const DEFAULT_TOKEN_LIMIT = 150_000;

export function messageLimit(): number {
  const raw = (process.env.USER_DAILY_MESSAGE_LIMIT ?? "").trim();
  if (raw.length === 0) return DEFAULT_MESSAGE_LIMIT; // не задано — мягкий дефолт клуба
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0
    ? parsed
    : DEFAULT_MESSAGE_LIMIT;
}

export function tokenLimit(): number {
  const raw = (process.env.USER_DAILY_TOKEN_LIMIT ?? "").trim();
  if (raw.length === 0) return DEFAULT_TOKEN_LIMIT;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : DEFAULT_TOKEN_LIMIT;
}

export function limitsEnabled(): boolean {
  return clubEnabled() && (messageLimit() > 0 || tokenLimit() > 0);
}

// --- Счётчик сообщений -----------------------------------------------------------------------

interface LimitsState {
  date: string;
  messages: Record<string, number>;
}

function limitsFilePath(): string {
  return join(dataDir(), "usage-limits.json");
}

function readState(): LimitsState {
  const today = localStamp().date;
  try {
    const raw = readFileSync(limitsFilePath(), "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as LimitsState).date === "string" &&
      (parsed as LimitsState).date === today &&
      typeof (parsed as LimitsState).messages === "object" &&
      parsed !== null
    )
      return parsed as LimitsState;
  } catch {
    /* нет файла или битый — начинаем новый день */
  }
  return { date: today, messages: {} };
}

function writeState(state: LimitsState): void {
  const file = limitsFilePath();
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state), "utf8");
  renameSync(tmp, file);
}

/** Отметить сообщение пользователя (зовёт inbound после решения о диспатче). */
export function countUserMessage(userId: string): void {
  if (!clubEnabled()) return;
  const state = readState();
  state.messages[userId] = (state.messages[userId] ?? 0) + 1;
  try {
    writeState(state);
  } catch (error) {
    console.error("[limits] счётчик сообщений не записан:", error);
  }
}

// --- Токены за сегодня -----------------------------------------------------------------------

/** Дата строки usage.jsonl в часовом поясе установки (ts строки — ISO UTC). */
function zonedDateOf(ts: string): string | null {
  const at = Date.parse(ts);
  if (Number.isNaN(at)) return null;
  try {
    const tz = (process.env.ASSISTANT_TIMEZONE ?? "").trim() || "UTC";
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(
      new Date(at),
    );
  } catch {
    return null;
  }
}

/** Суммарный расход пользователя за сегодня по usage.jsonl (поле user). */
export function tokensToday(userId: string, dataDirPath = dataDir()): number {
  const today = localStamp().date;
  const file = join(dataDirPath, "usage.jsonl");
  if (!existsSync(file)) return 0;
  let total = 0;
  try {
    const raw = readFileSync(file, "utf8");
    for (const line of raw.split("\n")) {
      if (line.length === 0) continue;
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        continue; // оборванная строка лога
      }
      if (typeof row !== "object" || row === null) continue;
      const record = row as { user?: unknown; ts?: unknown; total?: unknown };
      if (record.user !== userId) continue;
      if (zonedDateOf(String(record.ts ?? "")) !== today) continue;
      if (typeof record.total === "number" && record.total > 0)
        total += record.total;
    }
  } catch (error) {
    console.error("[limits] usage.jsonl не прочитан:", error);
  }
  return total;
}

// --- Вердикт ---------------------------------------------------------------------------------

export interface LimitUsage {
  readonly messages: number;
  readonly tokens: number;
  readonly messageLimit: number;
  readonly tokenLimit: number;
}

export type LimitVerdict =
  | { readonly ok: true; readonly usage: LimitUsage }
  | {
      readonly ok: false;
      readonly reason: "messages" | "tokens";
      readonly usage: LimitUsage;
    };

export function exemptFromQuota(userId: string): boolean {
  return /^\d+$/.test(userId) && (process.env.USER_QUOTA_EXEMPT_IDS ?? "").split(/[,\s]+/).includes(userId);
}

export function usageFor(userId: string): LimitUsage {
  const exempt = exemptFromQuota(userId);
  const messages = readState().messages[userId] ?? 0;
  return {
    messages,
    tokens: tokensToday(userId),
    messageLimit: exempt ? 0 : messageLimit(),
    tokenLimit: exempt ? 0 : tokenLimit(),
  };
}

/**
 * Проверка перед диспатчем: владелец и выключенные лимиты проходят всегда.
 * Лимит сообщений первичен (шаг дешёвый), токены — второй барьер (расход уже случился
 * за прошлые ходы дня).
 */
export function checkUserLimits(userId: string | null): LimitVerdict {
  const usage = usageFor(userId ?? "");
  if (userId === null || isOwnerTelegramUser(userId) || !limitsEnabled())
    return { ok: true, usage };
  if (usage.messageLimit > 0 && usage.messages >= usage.messageLimit)
    return { ok: false, reason: "messages", usage };
  if (usage.tokenLimit > 0 && usage.tokens >= usage.tokenLimit)
    return { ok: false, reason: "tokens", usage };
  return { ok: true, usage };
}
