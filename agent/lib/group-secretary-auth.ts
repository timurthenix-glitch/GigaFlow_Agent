import { isGroupKey } from "./group-memory.ts";

type AttrBag = Readonly<Record<string, string | readonly string[]>> | null | undefined;
type Principal = {
  readonly authenticator?: string;
  readonly principalType?: string;
  readonly attributes?: AttrBag;
} | null | undefined;
export type SecretaryAuthLike = {
  readonly current?: Principal;
  readonly initiator?: Principal;
} | null | undefined;

function attr(attrs: AttrBag, key: string): string | undefined {
  const value = attrs?.[key];
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return typeof value[0] === "string" ? value[0] : undefined;
  return undefined;
}

export type GroupSecretaryAuth = {
  readonly restricted: boolean;
  readonly groupKey: string | null;
  readonly chatType: string | null;
  readonly chatId: string | null;
  readonly userId: string | null;
  readonly guest: boolean;
};

/** Атрибуты, которые inbound кладёт в buildAuth для «Секретаря группы». */
export function groupSecretaryAuthFrom(auth: SecretaryAuthLike): GroupSecretaryAuth {
  const current = auth?.current;
  const initiator = auth?.initiator;
  const attrs =
    (current?.authenticator === "telegram-webhook" ? current.attributes : undefined) ??
    (initiator?.authenticator === "telegram-webhook" ? initiator.attributes : undefined) ??
    current?.attributes ??
    initiator?.attributes;
  const groupKey = attr(attrs, "iva_group_scope");
  return {
    restricted: attr(attrs, "iva_restricted") === "1",
    groupKey: isGroupKey(groupKey) ? groupKey : null,
    chatType: attr(attrs, "chat_type") ?? null,
    chatId: attr(attrs, "chat_id") ?? null,
    userId: attr(attrs, "user_id") ?? null,
    guest: attr(attrs, "iva_group_guest") === "1",
  };
}

export function groupSecretaryAuthFromCtx(ctx: unknown): GroupSecretaryAuth {
  const auth = (
    ctx as { session?: { auth?: SecretaryAuthLike } } | undefined
  )?.session?.auth;
  return groupSecretaryAuthFrom(auth);
}

export function isGroupSecretaryRestrictedTurn(ctx: unknown): boolean {
  return groupSecretaryAuthFromCtx(ctx).restricted;
}

