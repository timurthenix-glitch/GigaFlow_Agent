import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const root = mkdtempSync(join(tmpdir(), "gigaflow-secretary-admission-"));
process.env.ASSISTANT_DATA_DIR = join(root, "data");
process.env.ASSISTANT_TIMEZONE = "Europe/Moscow";
process.env.TELEGRAM_ALLOWED_USER_IDS = "42";
process.env.TELEGRAM_BOT_USERNAME = "GigaFlow_ai";
process.env.TELEGRAM_BOT_TOKEN = "1:test-token";

const { admitTelegramUpdate } = await import("./inbox.ts");
const memory = await import("../../agent/lib/group-memory.ts");

test.after(() => rmSync(root, { recursive: true, force: true }));

function update(input: {
  id: number;
  userId: number;
  chatId?: number;
  chatType?: string;
  text?: string;
  replyToBot?: boolean;
}) {
  return {
    update_id: input.id,
    message: {
      message_id: input.id,
      date: Math.floor(Date.now() / 1000),
      from: { id: input.userId, is_bot: false, first_name: "Тест" },
      chat: {
        id: input.chatId ?? -1001234567890,
        type: input.chatType ?? "supergroup",
        title: "MJR Prod",
      },
      text: input.text ?? "привет",
      ...(input.replyToBot
        ? { reply_to_message: { message_id: 1, from: { id: 999, is_bot: true } } }
        : {}),
    },
  };
}

async function admit(
  raw: ReturnType<typeof update> | Record<string, unknown>,
  queued: unknown[],
) {
  return admitTelegramUpdate(raw as never, {
    allowedUserIds: new Set(["42"]),
    botUsername: "GigaFlow_ai",
    colleaguesEnabledImpl: () => false,
    peerBotIdsImpl: () => new Set(),
    enqueueImpl: async (key: string, candidate: unknown) => {
      queued.push({ key, candidate });
    },
    logImpl: () => {},
    traceImpl: () => {},
  } as never);
}

test("mост: участник включённой группы проходит только в «Секретаря группы»", async () => {
  const group = await memory.enableGroup({
    chatId: "-1001234567890",
    title: "MJR Prod",
    by: "42",
  });
  // Без известного автора гость из лички не проходит; после сообщения в группе — проходит.
  let queued: unknown[] = [];
  assert.equal(await admit(update({ id: 1, userId: 7, chatType: "private", text: "что я пропустил?" }), queued), "terminal-drop");
  assert.equal(queued.length, 0);
  assert.equal(memory.captureGroupUpdate({ update_id: 5, message: update({ id: 5, userId: 7 }).message }), true);

  // 1. Неадресованное сообщение в группе не занимает очередь и не будит модель.
  queued = [];
  assert.equal(await admit(update({ id: 10, userId: 7, text: "просто разговор" }), queued), "terminal-drop");
  assert.equal(queued.length, 0);
  // 2. @упоминание — допущено.
  assert.equal(await admit(update({ id: 11, userId: 7, text: "@GigaFlow_ai что решили?" }), queued), "owned");
  assert.equal(queued.length, 1);
  // 3. Реплай на сообщение бота — допущено.
  queued = [];
  assert.equal(await admit(update({ id: 12, userId: 7, text: "а подробнее?", replyToBot: true }), queued), "owned");
  assert.equal(queued.length, 1);
  // 4. Чужая (не включённая) группа — отказ даже с @упоминанием.
  queued = [];
  assert.equal(
    await admit(update({ id: 13, userId: 7, chatId: -1007777777777, text: "@GigaFlow_ai что решили?" }), queued),
    "terminal-drop",
  );
  assert.equal(queued.length, 0);
  // 5. Личка известного участника — допущена.
  queued = [];
  assert.equal(await admit(update({ id: 14, userId: 7, chatType: "private", chatId: 7, text: "что я пропустил?" }), queued), "owned");
  assert.equal(queued.length, 1);
  // 6. Личка незнакомца — отказ.
  queued = [];
  assert.equal(await admit(update({ id: 15, userId: 99, chatType: "private", chatId: 99, text: "что решили?" }), queued), "terminal-drop");
  assert.equal(queued.length, 0);
  // 7. Callback от гостя не проводится через гостевой allowlist.
  queued = [];
  const callback = {
    update_id: 16,
    callback_query: {
      id: "cb-1",
      from: { id: 7, is_bot: false },
      data: "x",
      message: { message_id: 50, chat: { id: -1001234567890, type: "supergroup" } },
    },
  };
  assert.equal(await admit(callback, queued), "terminal-drop");
  assert.equal(queued.length, 0);
  // 8. Allowlisted участник (42) проходит как обычно.
  queued = [];
  assert.equal(await admit(update({ id: 17, userId: 42, chatType: "private", chatId: 42, text: "привет" }), queued), "owned");
  assert.equal(queued.length, 1);
  assert.equal(group.key, memory.groupKeyForChat("-1001234567890"));
});
