import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  captureGroupUpdate,
  deleteGroupArchive,
  disableGroup,
  enableGroup,
  getGroupByKey,
  getSeen,
  groupKeyForChat,
  groupStats,
  isGroupSecretaryParticipant,
  listEnabledGroups,
  markSeen,
  overviewGroup,
  parseWindowTime,
  readGroupMessages,
  searchGroupMessages,
  userEnabledGroups,
} from "./group-memory.ts";

function groupMessage(input: {
  updateId?: number;
  chatId?: number;
  messageId: number;
  userId: number;
  name?: string;
  username?: string;
  text?: string;
  caption?: string;
  date?: number;
  threadId?: number;
  replyTo?: number;
  photo?: boolean;
}) {
  const message: Record<string, unknown> = {
    message_id: input.messageId,
    date: input.date ?? Math.floor(Date.now() / 1000) - 60,
    from: {
      id: input.userId,
      is_bot: false,
      first_name: input.name ?? "Аня",
      ...(input.username ? { username: input.username } : {}),
    },
    chat: { id: input.chatId ?? -1001234567890, type: "supergroup", title: "MJR Prod" },
  };
  if (input.text !== undefined) message.text = input.text;
  if (input.caption !== undefined) message.caption = input.caption;
  if (input.threadId !== undefined) message.message_thread_id = input.threadId;
  if (input.replyTo !== undefined)
    message.reply_to_message = { message_id: input.replyTo };
  if (input.photo) message.photo = [{ file_id: "p" }];
  return { update_id: input.updateId ?? input.messageId, message };
}

test("group memory: capture, search, overview, seen, isolation, forget", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "gigaflow-group-memory-"));
  const savedData = process.env.ASSISTANT_DATA_DIR;
  const savedTz = process.env.ASSISTANT_TIMEZONE;
  process.env.ASSISTANT_DATA_DIR = tmp;
  process.env.ASSISTANT_TIMEZONE = "Europe/Moscow";
  try {
    const chatId = -1001234567890;
    const base = Math.floor(Date.now() / 1000) - 3600;
    // До включения ничего не пишется.
    assert.equal(captureGroupUpdate(groupMessage({ messageId: 1, userId: 42, text: "до" })), false);
    assert.deepEqual(listEnabledGroups(), []);

    const group = await enableGroup({
      chatId: String(chatId),
      title: "MJR Prod",
      username: "mjrprod",
      by: "42",
    });
    assert.equal(group.key, groupKeyForChat(chatId));
    assert.equal(listEnabledGroups().length, 1);
    assert.equal(getGroupByKey(group.key)?.enabled, true);

    const msgs = [
      { messageId: 10, userId: 42, name: "Иван", text: "Ребята, давайте в пятницу сделаем релиз. Кто за?", date: base },
      { messageId: 11, userId: 7, name: "Аня", username: "anya", text: "Да, договорились. Я подготовлю релизные заметки до четверга.", date: base + 60 },
      { messageId: 12, userId: 42, name: "Иван", text: "Я скину ссылку на сборку завтра.", date: base + 120, replyTo: 11 },
      { messageId: 13, userId: 7, name: "Аня", text: "А кто берёт выкладку?", date: base + 180 },
      { messageId: 14, userId: 42, name: "Иван", text: "Давай я. Напишу, когда всё будет готово.", date: base + 240 },
      { messageId: 15, userId: 8, name: "Петя", text: "ок", date: base + 300 },
      { messageId: 16, userId: 7, name: "Аня", caption: "Скриншот сборки", photo: true, date: base + 360 },
    ];
    for (const msg of msgs) assert.equal(captureGroupUpdate(groupMessage(msg)), true, `capture ${msg.messageId}`);
    // Дубликат апдейта не размножается.
    assert.equal(captureGroupUpdate(groupMessage(msgs[0]!)), false);
    // Бот и обычные пользователи вне группы не пишутся.
    const botMsg = groupMessage({ messageId: 17, userId: 99, text: "бот" });
    (botMsg.message.from as Record<string, unknown>).is_bot = true;
    assert.equal(captureGroupUpdate(botMsg), false);
    assert.equal(captureGroupUpdate(groupMessage({ messageId: 18, userId: 42, text: "другая", chatId: -1009999999999 })), false);

    const stored = readGroupMessages(group.key);
    assert.equal(stored.length, 7);
    assert.equal(stored[0]!.id, 10);
    assert.equal(stored[1]!.author.name, "Аня");
    assert.equal(stored[1]!.author.username, "anya");
    assert.equal(stored[2]!.replyTo, 11);
    assert.equal(stored.find((m) => m.id === 16)?.kind, "photo");
    assert.equal(stored.find((m) => m.id === 16)?.text, "Скриншот сборки");
    assert.equal(groupStats(group.key).participants, 3);

    // Русская морфология и стоп-слова.
    const found = searchGroupMessages(group.key, "что решили про пятницу?");
    assert.ok(found.tokens.includes("пятницу"));
    assert.ok(!found.tokens.includes("что"));
    assert.equal(found.messages[0]?.msg.id, 10);
    assert.ok(searchGroupMessages(group.key, "релиз").messages.length >= 2);
    assert.deepEqual(searchGroupMessages(group.key, "и про что").tokens, []);

    // Кандидаты: эвристика только помечает, не решает.
    const now = (base + 360) * 1000 + 1;
    const overview = overviewGroup(group.key, {}, now);
    assert.equal(overview.totals.messages, 7);
    assert.ok(overview.totals.decisions >= 2);
    assert.ok(overview.totals.promises >= 2);
    assert.ok(overview.totals.questions >= 2);
    const promiseIds = overview.promises.map((m) => m.id);
    assert.ok(promiseIds.includes(11));
    assert.ok(promiseIds.includes(12));
    const decision = overview.decisions.find((m) => m.id === 11);
    assert.equal(decision?.link, "https://t.me/mjrprod/11");

    // Участники и изоляция.
    assert.equal(isGroupSecretaryParticipant("7"), true);
    assert.equal(isGroupSecretaryParticipant("777"), false);
    assert.deepEqual(userEnabledGroups("7").map((g) => g.key), [group.key]);
    const other = await enableGroup({ chatId: "-1001111111111", title: "Другая", by: "42" });
    assert.equal(captureGroupUpdate(groupMessage({ messageId: 20, userId: 7, text: "релиз в другом чате", chatId: -1001111111111 })), true);
    assert.equal(readGroupMessages(other.key).length, 1);
    assert.equal(searchGroupMessages(group.key, "другом").messages.length, 0);

    // Личный курсор unread: только вперёд и только свой.
    assert.equal(getSeen(group.key, "7"), null);
    await markSeen(group.key, "7", 12, 1000);
    await markSeen(group.key, "7", 10, 1001); // назад нельзя
    assert.equal(getSeen(group.key, "7")?.msgId, 12);
    assert.equal(getSeen(group.key, "42"), null);
    const unreadForIvan = readGroupMessages(group.key).filter((m) => m.id > (getSeen(group.key, "42")?.msgId ?? 0));
    assert.ok(unreadForIvan.length >= 7);
    assert.equal(readGroupMessages(group.key).filter((m) => m.id > (getSeen(group.key, "7")?.msgId ?? 0)).length, 4);

    // Выключение останавливает захват; архив остаётся до forget.
    await disableGroup(chatId);
    assert.equal(captureGroupUpdate(groupMessage({ messageId: 30, userId: 7, text: "после выключения" })), false);
    assert.equal(readGroupMessages(group.key).length, 7);
    assert.equal(deleteGroupArchive(group.key), true);
    assert.equal(readGroupMessages(group.key).length, 0);
    assert.equal(getGroupByKey(group.key)?.enabled, false);
  } finally {
    if (savedData === undefined) delete process.env.ASSISTANT_DATA_DIR;
    else process.env.ASSISTANT_DATA_DIR = savedData;
    if (savedTz === undefined) delete process.env.ASSISTANT_TIMEZONE;
    else process.env.ASSISTANT_TIMEZONE = savedTz;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("group memory: date-only window is interpreted in the owner timezone", () => {
  const saved = process.env.ASSISTANT_TIMEZONE;
  process.env.ASSISTANT_TIMEZONE = "Europe/Moscow";
  try {
    assert.equal(parseWindowTime("2026-12-20"), Date.parse("2026-12-19T21:00:00.000Z"));
    assert.equal(parseWindowTime("2026-12-20", true), Date.parse("2026-12-20T20:59:59.000Z"));
    assert.equal(parseWindowTime("2026-12-20T09:00:00+03:00"), Date.parse("2026-12-20T06:00:00.000Z"));
  } finally {
    if (saved === undefined) delete process.env.ASSISTANT_TIMEZONE;
    else process.env.ASSISTANT_TIMEZONE = saved;
  }
});
