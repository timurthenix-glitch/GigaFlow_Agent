// «Секретарь группы»: отдельная от личного Vault память Telegram-чатов.
//
// Групповые сообщения — общие для всех участников чата, поэтому они никогда не
// попадают в daily/ или cards/ личного vault. Хранилище живёт в
// data/group-secretary/: реестр включённых чатов и append-only JSONL сообщений.
// Никаких фоновых вызовов модели: код только хранит, ищет и отдаёт модели
// evidence-окна; судит и формулирует ответ модель по узкому набору сообщений.

import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync as renameAtomicSync,
  rmSync,
  writeFileSync as writeFileAtomicSync,
} from "node:fs";
import { join } from "node:path";
import { dataDir } from "./data-dir.ts";
import { loadJsonStrict, saveJsonAtomic } from "./json-store.ts";

export const GROUP_SECRETARY_DIR = "group-secretary";
export const GROUP_DEFAULT_RETENTION_DAYS = 30;
export const GROUP_RETENTION_MAX_DAYS = 90;
export const GROUP_RETENTION_MIN_DAYS = 1;
const GROUP_KEY_RE = /^g_[a-f0-9]{10}$/u;
const MAX_STORED_MESSAGES = 5000;
const MAX_TEXT = 4096;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;

export type GroupKind = "text" | "photo" | "voice" | "video" | "document" | "sticker" | "other";

export type GroupRecord = {
  key: string;
  chatId: string;
  title: string;
  username?: string;
  enabled: boolean;
  enabledAt: number;
  enabledBy: string | null;
  retentionDays: number;
};

export type GroupAuthor = { id: string; name: string; username?: string };

export type GroupMessage = {
  v: 1;
  id: number;
  ts: number;
  author: GroupAuthor;
  text: string;
  kind: GroupKind;
  threadId?: number;
  replyTo?: number;
};

type Registry = { version: 1; groups: Record<string, GroupRecord> };

function rootDir(): string {
  return join(dataDir(), GROUP_SECRETARY_DIR);
}
function registryFile(): string {
  return join(rootDir(), "groups.json");
}
function dmScopeFile(): string {
  return join(rootDir(), "dm-scope.json");
}
export function isGroupKey(value: unknown): value is string {
  return typeof value === "string" && GROUP_KEY_RE.test(value);
}
export function groupKeyForChat(chatId: string | number): string {
  return `g_${createHash("sha256").update(`chat:${String(chatId)}`, "utf8").digest("hex").slice(0, 10)}`;
}
export function groupDirFor(key: string): string {
  if (!isGroupKey(key)) throw new Error("invalid group key");
  return join(rootDir(), key);
}
function messagesFile(key: string): string {
  return join(groupDirFor(key), "messages.jsonl");
}
function seenFile(key: string): string {
  return join(groupDirFor(key), "seen.json");
}

function emptyRegistry(): Registry {
  return { version: 1, groups: {} };
}

// Windows не даёт fsync каталога (EPERM), хотя файл уже опубликован атомарным
// rename. На Linux ошибка остаётся ошибкой; на Windows опубликованную запись
// принимаем, иначе локальная разработка и тесты не работают вовсе.
async function writeJsonFile(file: string, data: unknown): Promise<void> {
  try {
    await saveJsonAtomic(file, data, { mode: 0o600 });
  } catch (error) {
    const e = error as { code?: string; published?: boolean };
    if (process.platform === "win32" && e.published === true && e.code === "EATOMIC_WRITE_DURABILITY")
      return;
    throw error;
  }
}
function isGroupRecord(value: unknown): value is GroupRecord {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    isGroupKey(v.key) &&
    typeof v.chatId === "string" &&
    /^-?[0-9]{2,24}$/u.test(v.chatId) &&
    typeof v.title === "string" &&
    typeof v.enabled === "boolean" &&
    typeof v.enabledAt === "number" &&
    (v.enabledBy === null || typeof v.enabledBy === "string") &&
    typeof v.retentionDays === "number" &&
    Number.isInteger(v.retentionDays) &&
    v.retentionDays >= GROUP_RETENTION_MIN_DAYS &&
    v.retentionDays <= GROUP_RETENTION_MAX_DAYS
  );
}
function normalizeRegistry(raw: unknown): Registry {
  const out = emptyRegistry();
  if (!raw || typeof raw !== "object") return out;
  const groups = (raw as { groups?: unknown }).groups;
  if (!groups || typeof groups !== "object") return out;
  for (const [key, value] of Object.entries(groups as Record<string, unknown>)) {
    if (isGroupRecord(value) && value.key === key) out.groups[key] = value;
  }
  return out;
}

/** Синхронное чтение для моста и проверок доступа. Битый файл — fail closed. */
export function readGroupRegistry(): Registry {
  try {
    const raw = readFileSync(registryFile(), "utf8");
    return normalizeRegistry(JSON.parse(raw));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.error("[group-secretary] registry unreadable:", String(error));
    return emptyRegistry();
  }
}

export function getGroupByKey(key: string): GroupRecord | null {
  return isGroupKey(key) ? (readGroupRegistry().groups[key] ?? null) : null;
}
export function getEnabledGroupByChatId(chatId: string | number): GroupRecord | null {
  const id = String(chatId);
  return (
    Object.values(readGroupRegistry().groups).find(
      (group) => group.chatId === id && group.enabled,
    ) ?? null
  );
}
export function getGroupByChatId(chatId: string | number): GroupRecord | null {
  const id = String(chatId);
  return (
    Object.values(readGroupRegistry().groups).find((group) => group.chatId === id) ??
    null
  );
}
export function listEnabledGroups(): GroupRecord[] {
  return Object.values(readGroupRegistry().groups).filter((group) => group.enabled);
}

async function strictRegistry(): Promise<Registry> {
  const raw = await loadJsonStrict<unknown>(registryFile(), emptyRegistry());
  return normalizeRegistry(raw);
}

export async function enableGroup(input: {
  chatId: string | number;
  title: string;
  username?: string;
  by: string;
  retentionDays?: number;
}): Promise<GroupRecord> {
  const chatId = String(input.chatId);
  if (!/^-?[0-9]{2,24}$/u.test(chatId)) throw new Error("invalid group chat id");
  const registry = await strictRegistry();
  const existing = Object.values(registry.groups).find((g) => g.chatId === chatId);
  const retention = Math.max(
    GROUP_RETENTION_MIN_DAYS,
    Math.min(
      GROUP_RETENTION_MAX_DAYS,
      input.retentionDays ??
        existing?.retentionDays ??
        GROUP_DEFAULT_RETENTION_DAYS,
    ),
  );
  const record: GroupRecord = existing
    ? {
        ...existing,
        title: input.title || existing.title,
        ...(input.username ? { username: input.username } : {}),
        enabled: true,
        enabledAt: existing.enabled ? existing.enabledAt : Date.now(),
        enabledBy: input.by,
        retentionDays: retention,
      }
    : {
        key: groupKeyForChat(chatId),
        chatId,
        title: input.title || "Группа",
        ...(input.username ? { username: input.username } : {}),
        enabled: true,
        enabledAt: Date.now(),
        enabledBy: input.by,
        retentionDays: retention,
      };
  registry.groups[record.key] = record;
  mkdirSync(rootDir(), { recursive: true });
  await writeJsonFile(registryFile(), registry);
  mkdirSync(groupDirFor(record.key), { recursive: true });
  return record;
}

export async function disableGroup(chatId: string | number): Promise<GroupRecord | null> {
  const id = String(chatId);
  const registry = await strictRegistry();
  const record = Object.values(registry.groups).find((g) => g.chatId === id);
  if (!record) return null;
  record.enabled = false;
  await writeJsonFile(registryFile(), registry);
  return record;
}

export function deleteGroupArchive(key: string): boolean {
  if (!isGroupKey(key)) return false;
  const dir = groupDirFor(key);
  if (!existsSync(dir)) return false;
  rmSync(dir, { recursive: true, force: true });
  seenIdsCache.delete(key);
  lastPruned.delete(key);
  return true;
}

function normalizeText(text: string): string {
  return text
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/gu, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const STOP_WORDS = new Set([
  "что","как","кто","где","когда","почему","зачем","какой","какая","какие","какие-то",
  "про","для","это","нас","нам","мы","вы","они","он","она","оно","было","были","быть",
  "есть","или","если","уже","еще","ещё","так","там","тут","вот","меня","мне","тебя","тебе",
  "его","ее","её","их","все","всё","всех","них","него","нее","неё","бы","же","ли","по",
  "на","со","об","от","до","из","за","под","при","без","над","тем","чем","кто-то",
  "and","the","what","who","when","where","why","how","about","for","did","was","were",
  "is","are","of","to","in","on","with","we","they","our","you","this","that","it",
]);

export function queryTokens(query: string): string[] {
  return [
    ...new Set(
      normalizeText(query)
        .split(/\s+/u)
        .filter((token) => token.length >= 2 && !STOP_WORDS.has(token)),
    ),
  ].slice(0, 8);
}

const seenIdsCache = new Map<string, Set<number>>();
const lastPruned = new Map<string, number>();

function kindOf(msg: Record<string, unknown>, hasText: boolean): GroupKind | null {
  if (msg.photo) return "photo";
  if (msg.voice) return "voice";
  if (msg.video || msg.video_note || msg.animation) return "video";
  if (msg.document) return "document";
  if (msg.sticker) return "sticker";
  if (msg.location || msg.contact || msg.poll || msg.venue) return "other";
  if (hasText) return "text";
  return null;
}
function placeholder(kind: GroupKind, msg: Record<string, unknown>): string {
  if (kind === "photo") return "[фото]";
  if (kind === "voice") return "[голосовое сообщение]";
  if (kind === "video") return "[видео]";
  if (kind === "sticker") return "[стикер]";
  if (kind === "other") return "[вложение]";
  if (kind === "document") {
    const doc = msg.document as { file_name?: unknown } | undefined;
    return typeof doc?.file_name === "string"
      ? `[файл: ${doc.file_name.slice(0, 120)}]`
      : "[файл]";
  }
  return "";
}

function authorOf(from: Record<string, unknown>): GroupAuthor {
  const id = String(from.id ?? "");
  const first = typeof from.first_name === "string" ? from.first_name : "";
  const last = typeof from.last_name === "string" ? from.last_name : "";
  const username = typeof from.username === "string" ? from.username : undefined;
  const name = `${first} ${last}`.trim() || (username ? `@${username}` : `id ${id}`);
  return { id, name, ...(username ? { username } : {}) };
}

function readMessageFile(key: string): GroupMessage[] {
  const file = messagesFile(key);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const byId = new Map<number, GroupMessage>();
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line) as Partial<GroupMessage>;
      if (
        item &&
        item.v === 1 &&
        typeof item.id === "number" &&
        Number.isSafeInteger(item.id) &&
        typeof item.ts === "number" &&
        typeof item.text === "string" &&
        item.author &&
        typeof item.author.id === "string" &&
        typeof item.author.name === "string" &&
        typeof item.kind === "string"
      ) {
        byId.set(item.id, item as GroupMessage);
      }
    } catch {
      // Одна битая строка не должна прятать весь архив.
    }
  }
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function readGroupMessages(
  key: string,
  now = Date.now(),
): GroupMessage[] {
  const group = getGroupByKey(key);
  if (!group) return [];
  const cutoff = now - group.retentionDays * 24 * 60 * 60 * 1000;
  return readMessageFile(key).filter((msg) => msg.ts >= cutoff);
}

function pruneIfNeeded(key: string, now: number): void {
  const last = lastPruned.get(key) ?? 0;
  if (now - last < PRUNE_INTERVAL_MS) return;
  lastPruned.set(key, now);
  const group = getGroupByKey(key);
  if (!group) return;
  const cutoff = now - group.retentionDays * 24 * 60 * 60 * 1000;
  const messages = readMessageFile(key);
  const kept = messages
    .filter((msg) => msg.ts >= cutoff)
    .slice(-MAX_STORED_MESSAGES);
  if (kept.length === messages.length) return;
  try {
    mkdirSync(groupDirFor(key), { recursive: true });
    // Атомарная замена: файл читает агент, пока мост пишет.
    const tmp = `${messagesFile(key)}.tmp-${process.pid}`;
    writeFileAtomicSync(tmp, kept.map((msg) => JSON.stringify(msg)).join("\n") + "\n");
    renameAtomicSync(tmp, messagesFile(key));
    seenIdsCache.set(key, new Set(kept.map((msg) => msg.id)));
  } catch (error) {
    console.error("[group-secretary] prune failed:", String(error));
  }
}

/**
 * Захват одного Telegram-апдейта. Вызывается ДО allowlist и admission в мосте:
 * сообщения участников включённых групп архивируются без запуска модели.
 */
export function captureGroupUpdate(update: unknown, now = Date.now()): boolean {
  if (!update || typeof update !== "object") return false;
  const rawMsg = (update as { message?: unknown }).message;
  if (!rawMsg || typeof rawMsg !== "object") return false;
  const msg = rawMsg as Record<string, unknown>;
  const chat = msg.chat as Record<string, unknown> | undefined;
  const from = msg.from as Record<string, unknown> | undefined;
  if (!chat || !from || typeof chat.id !== "number") return false;
  if (chat.type !== "group" && chat.type !== "supergroup") return false;
  if (from.is_bot === true) return false;
  const actorId = from.id;
  if (typeof actorId !== "number" && typeof actorId !== "string") return false;
  const group = getEnabledGroupByChatId(chat.id);
  if (!group) return false;
  const messageId = msg.message_id;
  if (typeof messageId !== "number" || !Number.isSafeInteger(messageId)) return false;
  const rawText =
    typeof msg.text === "string"
      ? msg.text
      : typeof msg.caption === "string"
        ? msg.caption
        : "";
  if (/^\/secretary(?:@\w+)?(?:\s|$)/iu.test(rawText.trim())) return false;
  const hasText = rawText.trim().length > 0;
  const kind = kindOf(msg, hasText);
  if (kind === null) return false;
  const text = (hasText ? rawText.trim() : placeholder(kind, msg)).slice(0, MAX_TEXT);
  const record: GroupMessage = {
    v: 1,
    id: messageId,
    ts: typeof msg.date === "number" ? msg.date * 1000 : now,
    author: authorOf(from),
    text,
    kind,
    ...(typeof msg.message_thread_id === "number"
      ? { threadId: msg.message_thread_id }
      : {}),
    ...(typeof (msg.reply_to_message as { message_id?: unknown } | undefined)?.message_id === "number"
      ? { replyTo: (msg.reply_to_message as { message_id: number }).message_id }
      : {}),
  };
  try {
    mkdirSync(groupDirFor(group.key), { recursive: true });
    let seen = seenIdsCache.get(group.key);
    if (!seen) {
      seen = new Set(readMessageFile(group.key).map((m) => m.id));
      seenIdsCache.set(group.key, seen);
    }
    if (seen.has(messageId)) return false;
    pruneIfNeeded(group.key, now);
    seen = seenIdsCache.get(group.key) ?? seen;
    appendFileSync(messagesFile(group.key), `${JSON.stringify(record)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    seen.add(messageId);
    return true;
  } catch (error) {
    console.error("[group-secretary] capture failed:", String(error));
    return false;
  }
}

type SeenMap = Record<string, { msgId: number; ts: number }>;
function readSeen(key: string): SeenMap {
  try {
    const raw = JSON.parse(readFileSync(seenFile(key), "utf8")) as unknown;
    if (!raw || typeof raw !== "object") return {};
    return raw as SeenMap;
  } catch {
    return {};
  }
}
export function getSeen(key: string, userId: string): { msgId: number; ts: number } | null {
  const entry = readSeen(key)[userId];
  return entry && typeof entry.msgId === "number" ? entry : null;
}
export async function markSeen(
  key: string,
  userId: string,
  msgId: number,
  now = Date.now(),
): Promise<void> {
  if (!isGroupKey(key)) throw new Error("invalid group key");
  const seen = readSeen(key);
  const previous = seen[userId]?.msgId ?? 0;
  if (msgId < previous) return; // курсор только вперёд
  seen[userId] = { msgId, ts: now };
  mkdirSync(groupDirFor(key), { recursive: true });
  await writeJsonFile(seenFile(key), seen);
}

function readDmScopeMap(): Record<string, string> {
  try {
    const raw = JSON.parse(readFileSync(dmScopeFile(), "utf8")) as unknown;
    if (!raw || typeof raw !== "object") return {};
    return raw as Record<string, string>;
  } catch {
    return {};
  }
}
export function getDmScope(userId: string): string | null {
  const key = readDmScopeMap()[userId];
  return isGroupKey(key) ? key : null;
}
export async function setDmScope(userId: string, key: string): Promise<void> {
  if (!isGroupKey(key)) throw new Error("invalid group key");
  const map = readDmScopeMap();
  map[userId] = key;
  mkdirSync(rootDir(), { recursive: true });
  await writeJsonFile(dmScopeFile(), map);
}

export function isGroupSecretaryParticipant(
  userId: string | null | undefined,
  key?: string,
): boolean {
  if (!userId) return false;
  const groups = key
    ? [getGroupByKey(key)].filter((g): g is GroupRecord => g !== null)
    : listEnabledGroups();
  return groups.some(
    (group) =>
      group.enabled &&
      readMessageFile(group.key).some((msg) => msg.author.id === userId),
  );
}
export function userEnabledGroups(userId: string): GroupRecord[] {
  return listEnabledGroups().filter((group) =>
    readMessageFile(group.key).some((msg) => msg.author.id === userId),
  );
}
export function groupHasParticipant(key: string, userId: string): boolean {
  return readMessageFile(key).some((msg) => msg.author.id === userId);
}
export function groupStats(key: string, now = Date.now()): {
  messages: number;
  participants: number;
  firstTs: number | null;
  lastTs: number | null;
} {
  const messages = readGroupMessages(key, now);
  return {
    messages: messages.length,
    participants: new Set(messages.map((m) => m.author.id)).size,
    firstTs: messages[0]?.ts ?? null,
    lastTs: messages.at(-1)?.ts ?? null,
  };
}

export function ownerTimeZoneSafe(): string {
  return process.env.ASSISTANT_TIMEZONE?.trim() || "UTC";
}
export function formatGroupTime(ts: number, tz = ownerTimeZoneSafe()): string {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .format(new Date(ts))
      .replace(" ", " ");
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace("T", " ");
  }
}
export function telegramMessageLink(
  group: Pick<GroupRecord, "chatId" | "username">,
  msgId: number,
  threadId?: number,
): string | null {
  if (group.username) {
    return `https://t.me/${group.username}/${msgId}`;
  }
  const raw = group.chatId.startsWith("-100")
    ? group.chatId.slice(4)
    : group.chatId.startsWith("-")
      ? group.chatId.slice(1)
      : null;
  if (!raw) return null;
  return threadId
    ? `https://t.me/c/${raw}/${threadId}/${msgId}`
    : `https://t.me/c/${raw}/${msgId}`;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export type GroupMessageView = {
  id: number;
  at: string;
  author: string;
  authorId: string;
  text: string;
  kind: GroupKind;
  link?: string;
  threadId?: number;
  replyTo?: number;
};
export function messageView(
  group: GroupRecord,
  msg: GroupMessage,
  maxText = 700,
): GroupMessageView {
  const link = telegramMessageLink(group, msg.id, msg.threadId);
  return {
    id: msg.id,
    at: formatGroupTime(msg.ts),
    author: msg.author.name,
    authorId: msg.author.id,
    text: clip(msg.text, maxText),
    kind: msg.kind,
    ...(link ? { link } : {}),
    ...(msg.threadId !== undefined ? { threadId: msg.threadId } : {}),
    ...(msg.replyTo !== undefined ? { replyTo: msg.replyTo } : {}),
  };
}

export type DateWindow = { since?: number; until?: number };
export function parseWindowTime(
  value: string | undefined,
  endOfDay = false,
): number | undefined {
  if (!value?.trim()) return undefined;
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(v)) {
    const [y, m, d] = v.split("-").map(Number);
    const tz = ownerTimeZoneSafe();
    // Преобразуем локальную полночь в UTC-момент через Intl без внешних библиотек.
    try {
      const formatter = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      });
      let guess = Date.UTC(y!, m! - 1, d!, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0);
      for (let i = 0; i < 3; i++) {
        const parts = Object.fromEntries(
          formatter.formatToParts(new Date(guess)).map((p) => [p.type, p.value]),
        );
        const seen = Date.UTC(
          Number(parts.year),
          Number(parts.month) - 1,
          Number(parts.day),
          Number(parts.hour),
          Number(parts.minute),
          Number(parts.second),
        );
        const wanted = Date.UTC(y!, m! - 1, d!, endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0);
        guess += wanted - seen;
      }
      return guess;
    } catch {
      return Date.parse(`${v}T${endOfDay ? "23:59:59" : "00:00:00"}Z`);
    }
  }
  const parsed = Date.parse(v);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function filterMessages(
  messages: readonly GroupMessage[],
  window: DateWindow = {},
): GroupMessage[] {
  return messages.filter(
    (msg) =>
      (window.since === undefined || msg.ts >= window.since) &&
      (window.until === undefined || msg.ts <= window.until),
  );
}

export function searchGroupMessages(
  key: string,
  query: string,
  limit = 20,
): { messages: Array<{ msg: GroupMessage; score: number }>; tokens: string[] } {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return { messages: [], tokens };
  const phrase = normalizeText(query);
  const scored = readGroupMessages(key)
    .map((msg) => {
      const haystack = normalizeText(
        `${msg.text} ${msg.author.name} ${msg.author.username ?? ""}`,
      );
      let matched = 0;
      for (const token of tokens) if (haystack.includes(token)) matched += 1;
      if (matched === 0) return null;
      const score = matched / tokens.length + (phrase && haystack.includes(phrase) ? 0.75 : 0);
      return { msg, score };
    })
    .filter((v): v is { msg: GroupMessage; score: number } => v !== null)
    .sort((a, b) => b.score - a.score || b.msg.ts - a.msg.ts);
  return { messages: scored.slice(0, Math.max(1, Math.min(40, limit))), tokens };
}

const DECISION_RE =
  /(?:^|[^a-zа-яё])(?:реш(?:или|ено|ени[ея])|договорил(?:ись|ась|ися)|согласовал(?:и|ась)?|остановил(?:ись|ась)|выбрал(?:и|а)?|принял(?:и|а)? решени[ея]|пусть будет|давай(?:те)?|итого|decided|agreed|settled on)(?=$|[^a-zа-яё])/iu;
const PROMISE_RE =
  /(?:^|[^a-zа-яё])(?:обещ(?:ал|ала|аю|ает|ание)|скин(?:у|ет)|пришл(?:ю|ёт|ет)|сдела(?:ю|ет)|напиш(?:у|ет)|позвон(?:ю|ит)|оплач(?:у|у|ит)|занес(?:у|ет)|забер(?:у|ёт|ет)|подготовл(?:ю|ит)|отправл(?:ю|ит)|покаж(?:у|ет)|собер(?:у|ёт)|купл(?:ю|ит)|закаж(?:у|ет)|найд(?:у|ёт)|провер(?:ю|ит)|отвеч(?:у|ит)|займусь|сделаю|пришлю|напишу|позвоню|i'?ll|i will|will send|will do|by (?:mon|tues|wednes|thurs|fri|satur|sun)day)(?=$|[^a-zа-яё])/iu;
const QUESTION_RE = /\?/u;

export type OverviewResult = {
  totals: { messages: number; participants: number; promises: number; decisions: number; questions: number };
  participants: Array<{ id: string; name: string; messages: number }>;
  decisions: GroupMessageView[];
  promises: GroupMessageView[];
  questions: GroupMessageView[];
};
export function overviewGroup(
  key: string,
  window: DateWindow = {},
  now = Date.now(),
): OverviewResult {
  const group = getGroupByKey(key);
  if (!group) {
    return {
      totals: { messages: 0, participants: 0, promises: 0, decisions: 0, questions: 0 },
      participants: [],
      decisions: [],
      promises: [],
      questions: [],
    };
  }
  const messages = filterMessages(readGroupMessages(key, now), window);
  const decisions = messages.filter((m) => DECISION_RE.test(m.text));
  const promises = messages.filter((m) => PROMISE_RE.test(m.text));
  const questions = messages.filter((m) => QUESTION_RE.test(m.text));
  const counts = new Map<string, { name: string; count: number }>();
  for (const msg of messages) {
    const found = counts.get(msg.author.id);
    if (found) found.count += 1;
    else counts.set(msg.author.id, { name: msg.author.name, count: 1 });
  }
  return {
    totals: {
      messages: messages.length,
      participants: counts.size,
      promises: promises.length,
      decisions: decisions.length,
      questions: questions.length,
    },
    participants: [...counts.entries()]
      .map(([id, v]) => ({ id, name: v.name, messages: v.count }))
      .sort((a, b) => b.messages - a.messages),
    // Модель получает кандидатов по ключевым словам и обязана прочитать их,
    // а не считать эвристику готовым решением.
    decisions: decisions.slice(-15).map((m) => messageView(group, m, 500)),
    promises: promises.slice(-20).map((m) => messageView(group, m, 500)),
    questions: questions.slice(-15).map((m) => messageView(group, m, 500)),
  };
}
