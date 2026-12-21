import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertUserAllowed,
  buildInitData,
  parseAllowedUserIds,
  validateInitData,
} from "./auth.ts";
import { HttpError } from "./errors.ts";

const token = "123456789:TEST_secret_token_for_tests";
const nowMs = Date.UTC(2026, 11, 21, 12, 0, 0);
const nowSec = Math.floor(nowMs / 1000);
const user = { id: 1727165608, first_name: "Тимур", username: "owner", language_code: "ru" };

function errorCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof HttpError);
    return error.code;
  }
  assert.fail("ожидалась ошибка");
}

await test("валидный initData проходит проверку и возвращает пользователя", () => {
  const initData = buildInitData(token, user, { authDate: nowSec });
  const parsed = validateInitData(initData, token, { nowMs });
  assert.equal(parsed.id, 1727165608);
  assert.equal(parsed.firstName, "Тимур");
  assert.equal(parsed.username, "owner");
  assert.equal(parsed.languageCode, "ru");
});

await test("пустой initData и отсутствие hash отклоняются", () => {
  assert.equal(errorCode(() => validateInitData("", token, { nowMs })), "AUTH_MISSING");
  assert.equal(errorCode(() => validateInitData("user=%7B%7D&auth_date=1", token, { nowMs })), "AUTH_INVALID");
});

await test("подмена пользователя или hash не проходит", () => {
  const initData = buildInitData(token, user, { authDate: nowSec });
  const params = new URLSearchParams(initData);
  const tampered = new URLSearchParams(params);
  tampered.set("user", JSON.stringify({ ...user, id: 999 }));
  assert.equal(errorCode(() => validateInitData(tampered.toString(), token, { nowMs })), "AUTH_INVALID");

  const badHash = new URLSearchParams(params);
  badHash.set("hash", "0".repeat(64));
  assert.equal(errorCode(() => validateInitData(badHash.toString(), token, { nowMs })), "AUTH_INVALID");
});

await test("подпись с другим токеном не принимается", () => {
  const initData = buildInitData(token, user, { authDate: nowSec });
  assert.equal(
    errorCode(() => validateInitData(initData, "999:OTHER_TOKEN", { nowMs })),
    "AUTH_INVALID",
  );
});

await test("старый initData отклоняется, свежий в пределах суток принимается", () => {
  const old = buildInitData(token, user, { authDate: nowSec - 25 * 60 * 60 });
  assert.equal(errorCode(() => validateInitData(old, token, { nowMs })), "AUTH_EXPIRED");
  const yesterday = buildInitData(token, user, { authDate: nowSec - 23 * 60 * 60 });
  assert.equal(validateInitData(yesterday, token, { nowMs }).id, user.id);
  const future = buildInitData(token, user, { authDate: nowSec + 600 });
  assert.equal(errorCode(() => validateInitData(future, token, { nowMs })), "AUTH_INVALID");
});

await test("signature и дополнительные поля входят в проверяемую строку", () => {
  const initData = buildInitData(token, user, {
    authDate: nowSec,
    extra: { signature: "abc", chat_type: "private" },
  });
  assert.equal(validateInitData(initData, token, { nowMs }).id, user.id);
  const tampered = initData.replace("chat_type=private", "chat_type=group");
  assert.equal(errorCode(() => validateInitData(tampered, token, { nowMs })), "AUTH_INVALID");
});

await test("allowlist: свои проходят, чужие получают NOT_ALLOWED", () => {
  const allowed = parseAllowedUserIds("1727165608, 7743871052, junk, -5");
  assert.deepEqual([...allowed], [1727165608, 7743871052]);
  assert.doesNotThrow(() => assertUserAllowed({ id: 1727165608, firstName: "Тимур" }, allowed));
  assert.throws(
    () => assertUserAllowed({ id: 1, firstName: "Чужой" }, allowed),
    (error: unknown) => error instanceof HttpError && error.code === "NOT_ALLOWED" && error.status === 403,
  );
  assert.doesNotThrow(() => assertUserAllowed({ id: 1, firstName: "Кто угодно" }, new Set()));
});
