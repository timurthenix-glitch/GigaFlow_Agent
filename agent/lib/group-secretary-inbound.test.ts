import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Свежий процесс Node test: env до импорта inbound/i18n.
const root = mkdtempSync(join(tmpdir(), "gigaflow-secretary-inbound-"));
process.env.ASSISTANT_DATA_DIR = join(root, "data");
process.env.ASSISTANT_VAULT_DIR = join(root, "vault");
process.env.ASSISTANT_TIMEZONE = "Europe/Moscow";
process.env.AGENT_LANGUAGE = "ru";
process.env.TELEGRAM_ALLOWED_USER_IDS = "42";
process.env.TELEGRAM_BOT_USERNAME = "GigaFlow_ai";
process.env.TELEGRAM_BOT_TOKEN = "1:test-token";

const inbound = await import("./telegram-inbound.ts");
const memory = await import("./group-memory.ts");
const auth = await import("./group-secretary-auth.ts");
const { noticeSender } = await import("./outbox.ts");

test.after(() => rmSync(root, { recursive: true, force: true }));

type Message = Parameters<typeof inbound.runTelegramInbound>[0];
type Effects = Parameters<typeof inbound.runTelegramInbound>[1];

function view(raw: Record<string, unknown>): Message {
  const chat = raw.chat as { id: number; type: string; title?: string; username?: string };
  const from = raw.from as { id: number };
  return {
    attachments: [],
    caption: typeof raw.caption === "string" ? raw.caption : "",
    chat: {
      id: String(chat.id),
      type: chat.type,
      ...(chat.title ? { title: chat.title } : {}),
      ...(chat.username ? { username: chat.username } : {}),
    },
    from: { id: String(from.id), isBot: false },
    messageId: String(raw.message_id),
    raw,
    text: typeof raw.text === "string" ? raw.text : "",
  };
}
function groupRaw(userId: number, text: string, id = 100): Record<string, unknown> {
  return {
    message_id: id,
    date: Math.floor(Date.now() / 1000),
    chat: { id: -1001234567890, type: "supergroup", title: "MJR Prod", username: "mjrprod" },
    from: { id: userId, is_bot: false, first_name: userId === 7 ? "Аня" : "Иван", username: userId === 7 ? "anya" : "ivan" },
    text,
  };
}
function privateRaw(userId: number, text: string): Record<string, unknown> {
  return {
    message_id: 200,
    date: Math.floor(Date.now() / 1000),
    chat: { id: userId, type: "private" },
    from: { id: userId, is_bot: false, first_name: "Аня" },
    text,
  };
}
function harness() {
  const sent: string[] = [];
  let accepted = 0;
  let typing = 0;
  const effects: Effects = {
    botUsername: "GigaFlow_ai",
    request: () => Promise.resolve({ body: { result: {} } }),
    sendMessage: noticeSender(async (text: string) => {
      sent.push(text);
      return null;
    }),
    startTyping: async () => {
      typing += 1;
      return undefined;
    },
    describeImage: async () => "",
    chatModelSeesImages: async () => false,
    transcribe: async () => "",
    onAccepted: async () => {
      accepted += 1;
    },
    onAbandoned: async () => {},
    consumeCancelledMark: () => false,
  };
  return { effects, sent, stats: () => ({ accepted, typing }) };
}

const CHAT = -1001234567890;
const KEY = memory.groupKeyForChat(CHAT);

test("секретарь группы: гость, владелец, группы, личка и границы", async () => {
  const group = await memory.enableGroup({
    chatId: String(CHAT),
    title: "MJR Prod",
    username: "mjrprod",
    by: "42",
  });
  assert.equal(group.key, KEY);
  // Участник Аня (7) написала в группе после включения → она известный участник.
  assert.equal(memory.captureGroupUpdate({ update_id: 1, message: groupRaw(7, "Привет, я подготовлю релиз к пятнице") }), true);
  assert.equal(memory.captureGroupUpdate({ update_id: 2, message: groupRaw(42, "Договорились, я скину ссылку", 1000) }), true);

  // 1. Гость-участник @упоминает бота в группе: получает модельный ход с жёстким allowlist.
  const guest = harness();
  const guestTurn = await inbound.runTelegramInbound(
    view(groupRaw(7, "@GigaFlow_ai что решили по релизу?", 101)),
    guest.effects,
  );
  assert.ok(guestTurn, "guest addressed group message should be dispatched in secretary group");
  assert.equal(guestTurn.auth?.attributes.chat_type, "supergroup");
  assert.equal(guestTurn.auth?.attributes.user_id, "7");
  assert.equal(guestTurn.auth?.attributes.iva_group_scope, KEY);
  assert.equal(guestTurn.auth?.attributes.iva_restricted, "1");
  assert.equal(guestTurn.auth?.attributes.iva_tool_allowlist, "group_recall");
  assert.equal(guestTurn.auth?.attributes.iva_group_guest, "1");
  assert.equal(guestTurn.state?.conversationId, "member:7");
  const parsedGuest = auth.groupSecretaryAuthFrom({ current: guestTurn.auth, initiator: guestTurn.auth });
  assert.equal(parsedGuest.restricted, true);
  assert.equal(parsedGuest.guest, true);
  assert.equal(parsedGuest.groupKey, KEY);
  assert.equal(guest.stats().accepted, 1);

  // 2. Владелец (allowlist) в секретарской группе тоже ограничен групповой памятью,
  //    но помечен не как гость; у него своя беседа.
  const owner = harness();
  const ownerTurn = await inbound.runTelegramInbound(
    view(groupRaw(42, "@GigaFlow_ai что я обещал?", 102)),
    owner.effects,
  );
  assert.ok(ownerTurn);
  assert.equal(ownerTurn.auth?.attributes.iva_restricted, "1");
  assert.equal(ownerTurn.auth?.attributes.iva_tool_allowlist, "group_recall");
  assert.equal(ownerTurn.auth?.attributes.iva_group_guest, undefined);
  assert.equal(ownerTurn.state?.conversationId, "member:42");

  // 3. Обращение без @/реплая не запускает модель и не печатает «печатает…».
  const quiet = harness();
  const quietTurn = await inbound.runTelegramInbound(
    view(groupRaw(7, "просто обсуждаем без бота", 103)),
    quiet.effects,
  );
  assert.equal(quietTurn, null);
  assert.equal(quiet.stats().accepted, 0);
  assert.equal(quiet.stats().typing, 0);

  // 4. Посторонний в другой (не включённой) группе — тишина, модель не запускается.
  const stranger = harness();
  const otherGroupRaw = groupRaw(99, "@GigaFlow_ai что решили?", 104);
  (otherGroupRaw.chat as { id: number }).id = -1007777777777;
  const strangerTurn = await inbound.runTelegramInbound(
    view(otherGroupRaw),
    stranger.effects,
  );
  assert.equal(strangerTurn, null);
  assert.equal(stranger.stats().accepted, 0);

  // 5. Deep-link в личке открывает выбранную группу участнику и запоминает scope.
  const deep = harness();
  const deepTurn = await inbound.runTelegramInbound(
    view(privateRaw(7, `/start ${KEY}`)),
    deep.effects,
  );
  assert.equal(deepTurn, null);
  assert.equal(memory.getDmScope("7"), KEY);
  assert.match(deep.sent.join("\n"), /MJR Prod/);

  // 6. Следующее личное сообщение гостя — модельный ход только с group_recall.
  const dm = harness();
  const dmTurn = await inbound.runTelegramInbound(
    view(privateRaw(7, "Что я пропустил?")),
    dm.effects,
  );
  assert.ok(dmTurn);
  assert.equal(dmTurn.auth?.attributes.chat_type, "private");
  assert.equal(dmTurn.auth?.attributes.iva_group_scope, KEY);
  assert.equal(dmTurn.auth?.attributes.iva_restricted, "1");
  assert.equal(dmTurn.auth?.attributes.iva_tool_allowlist, "group_recall");
  assert.equal(dmTurn.auth?.attributes.iva_group_guest, "1");

  // 7. Незнакомец в личке не допускается.
  const outsider = harness();
  const outsiderTurn = await inbound.runTelegramInbound(
    view(privateRaw(99, "Что я пропустил?")),
    outsider.effects,
  );
  assert.equal(outsiderTurn, null);
  assert.equal(outsider.stats().accepted, 0);
  assert.ok(outsider.sent.length > 0);

  // 8. Чужой deep-link не раскрывает группу.
  const badDeep = harness();
  assert.equal(
    await inbound.runTelegramInbound(view(privateRaw(99, `/start ${KEY}`)), badDeep.effects),
    null,
  );
  assert.equal(memory.getDmScope("99"), null);

  // 9. Владелец может вставить ссылку текстом — она тоже открывает нужную группу.
  const pasted = harness();
  assert.equal(
    await inbound.runTelegramInbound(
      view(privateRaw(42, `https://t.me/GigaFlow_ai?start=${KEY}`)),
      pasted.effects,
    ),
    null,
  );
  assert.equal(memory.getDmScope("42"), KEY);
  assert.match(pasted.sent.join("\n"), /MJR Prod/);

  // 10. Группа не входит в личный daily-vault.
  const { existsSync, readdirSync } = await import("node:fs");
  const daily = join(root, "vault", "daily");
  assert.equal(existsSync(daily) ? readdirSync(daily).length : 0, 0);
});

test("group_recall: «что я пропустил» видит чужие сообщения и двигает только свой курсор", async () => {
  const tool = (await import("../tools/group_recall.ts")).default;
  const attrs = {
    chat_id: "7",
    chat_type: "private",
    user_id: "7",
    iva_group_scope: KEY,
    iva_restricted: "1",
    iva_tool_allowlist: "group_recall",
    iva_group_guest: "1",
  };
  const ctx = {
    session: {
      id: "s",
      turn: { id: "t" },
      auth: {
        initiator: { authenticator: "telegram-webhook", principalType: "user", attributes: attrs },
        current: { authenticator: "telegram-webhook", principalType: "user", attributes: attrs },
      },
    },
  };
  const before = memory.getSeen(KEY, "7");
  assert.equal(before, null);
  const first = (await tool.execute({ action: "unread", limit: 10 }, ctx as never)) as {
    ok: boolean;
    newMessagesCount: number;
    messages: Array<{ id: number; authorId: string }>;
  };
  assert.equal(first.ok, true);
  // Своё сообщение id 100 не считается пропущенным; сообщение владельца id 1000 — считается.
  assert.equal(first.newMessagesCount, 1);
  assert.deepEqual(first.messages.map((m) => m.id), [1000]);
  assert.notEqual(memory.getSeen(KEY, "7"), null);
  const second = (await tool.execute({ action: "unread" }, ctx as never)) as {
    newMessagesCount: number;
  };
  assert.equal(second.newMessagesCount, 0);
  // В группе личный unread запрещён: ответ увидели бы все.
  const inGroupAttrs = { ...attrs, chat_id: String(CHAT), chat_type: "supergroup", user_id: "1727165608" };
  const groupCtx = {
    session: {
      id: "s",
      turn: { id: "t" },
      auth: {
        initiator: { authenticator: "telegram-webhook", principalType: "user", attributes: inGroupAttrs },
        current: { authenticator: "telegram-webhook", principalType: "user", attributes: inGroupAttrs },
      },
    },
  };
  const forbidden = (await tool.execute({ action: "unread" }, groupCtx as never)) as {
    ok: boolean;
    error?: string;
  };
  assert.equal(forbidden.ok, false);
  assert.match(forbidden.error ?? "", /только в личном чате/u);
});
