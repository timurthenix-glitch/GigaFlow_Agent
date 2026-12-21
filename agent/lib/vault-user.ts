// Клубный режим: ОДИН бот на многих пользователей, у каждого — своя память.
//
// Upstream Ива однопользовательская (docs/ru/faq.md: «vault принадлежит одному человеку»).
// В клубе память изоляция даётся каталогами: telegram-ход пользователя X живёт в
// vault/users/<id>/ (daily/, cards/, CORE.md, PERSONA.md), фоновые процессы (ночь,
// Brain, Brief) работают с vault пользователя-владельца. Корневой vault остаётся
// тем, что создаёт init-vault, — туда никто из клуба не пишет.
//
// Выключатель: TELEGRAM_SHARED_VAULT=1 возвращает прежнее поведение (один vault на всех).
//
// Владелец — первый ID из TELEGRAM_ALLOWED_USER_IDS (тем же правилом, каким ходят
// Notice: scripts/proactive/tick.ts ownerChat) или явный TELEGRAM_OWNER_ID.
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";

/**
 * Первый заход пользователя: vault/users/<id> пуст — сеем шаблон из vault-template/
 * (CORE, MOC, schema, пустые каталоги карточек), чтобы CORE/персона и write_card
 * работали с первого сообщения. Идемпотентно: существующий каталог не трогаем.
 */
export function ensureUserVaultSeeded(root: string, userId: string): void {
  if (!clubEnabled()) return;
  const dir = userVaultDir(root, userId);
  if (!/^[0-9]{2,20}$/.test(userId) || existsSync(dir)) return;
  const template = join(process.cwd(), "vault-template");
  if (!existsSync(template)) return;
  try {
    cpSync(template, dir, { recursive: true });
  } catch (error) {
    console.error(`[club] шаблон памяти для ${userId} не посеялся:`, error);
  }
}

export function clubEnabled(): boolean {
  return (process.env.TELEGRAM_SHARED_VAULT ?? "").trim() !== "1";
}

/** Идентификатор telegram-пользователя из auth-атрибутов хода; не-telegram ход — null. */
export function telegramUserIdOfAuth(auth: {
  readonly initiator?: {
    readonly authenticator?: string;
    readonly attributes?: Readonly<Record<string, unknown>> | null;
  } | null;
  readonly current?: {
    readonly authenticator?: string;
    readonly attributes?: Readonly<Record<string, unknown>> | null;
  } | null;
} | undefined): string | null {
  const pick = (attributes: Readonly<Record<string, unknown>> | null | undefined) => {
    const id = attributes?.user_id;
    if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return String(id);
    return typeof id === "string" && USER_ID_SAFE.test(id) ? id : null;
  };
  const initiator = auth?.initiator;
  if (initiator?.authenticator === "telegram-webhook") return pick(initiator.attributes);
  return pick(auth?.current?.attributes);
}

/** ctx хода eve → telegram-пользователь или null (фоновый ход, CLI, расписание). */
export function turnTelegramUserId(ctx: unknown): string | null {
  const auth = (
    ctx as
      | {
          session?: {
            auth?: {
              initiator?: { authenticator?: string; attributes?: unknown };
              current?: { authenticator?: string; attributes?: unknown };
            };
          };
        }
      | undefined
  )?.session?.auth;
  if (!auth) return null;
  return telegramUserIdOfAuth(auth as Parameters<typeof telegramUserIdOfAuth>[0]);
}

const USER_ID_SAFE = /^[0-9]{2,20}$/;

/** Каталог памяти пользователя внутри корневого vault. Id проверяется: путь строится
 * только из числового telegram-id, не из чужой строки. */
export function userVaultDir(root: string, userId: string): string {
  if (!USER_ID_SAFE.test(userId)) return root;
  return join(root, "users", userId);
}

/**
 * Владелец установки: явный TELEGRAM_OWNER_ID или первый ID allowlist (как у Notice).
 * Пусто, когда не настроено вовсе.
 */
export function telegramOwnerId(): string | null {
  const explicit = (process.env.TELEGRAM_OWNER_ID ?? "").trim();
  if (explicit) return explicit;
  const first = (process.env.TELEGRAM_ALLOWED_USER_IDS ?? "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)[0];
  return first ?? null;
}

export function isOwnerTelegramUser(userId: string | null | undefined): boolean {
  if (!userId) return false;
  return userId === telegramOwnerId();
}

/**
 * Vault telegram-хода: клуб включён и ход от пользователя → users/<id>; иначе корневой.
 * Для фоновых ходов (ночь, Brief, helper) это всегда корневой vault — но ночь и Brief в
 * клубе сами целятся в users/<владелец> (scripts/memory/night.ts), потому что память
 * владельца теперь там.
 */
export function telegramTurnVaultDir(root: string, userId: string | null): string {
  if (!clubEnabled() || userId === null) return root;
  return userVaultDir(root, userId);
}

// File tools must use the same profile as the turn instructions.
export function profileToolTarget(path: string, ctx: unknown, root: string) {
  if (!clubEnabled()) return null;
  const name = path.split(/[\\/]/).at(-1)?.toUpperCase();
  if (name !== "CORE.MD" && name !== "PERSONA.MD") return null;
  const id = turnTelegramUserId(ctx);
  if (!id || !USER_ID_SAFE.test(id)) throw new Error("Missing personal profile identity");
  const vault = userVaultDir(root, id);
  return { vault, path: join(vault, name === "CORE.MD" ? "CORE.md" : "PERSONA.md") };
}

export function turnTimeZone(ctx: unknown): string | undefined {
  const id = turnTelegramUserId(ctx);
  return (id && USER_ID_SAFE.test(id) && process.env["ASSISTANT_TIMEZONE_" + id]?.trim()) || process.env.ASSISTANT_TIMEZONE;
}
