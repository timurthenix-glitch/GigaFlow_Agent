import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError } from "./errors.ts";
import {
  fallbackEmoji,
  normalizeRecognition,
  parseRecognitionContent,
  recognizeFood,
} from "./vision.ts";

await test("parseRecognitionContent: чистый JSON, markdown-обёртка и текст вокруг", () => {
  assert.deepEqual(parseRecognitionContent('{"dish":"Суп"}'), { dish: "Суп" });
  assert.deepEqual(parseRecognitionContent('```json\n{"dish":"Суп"}\n```'), { dish: "Суп" });
  assert.deepEqual(parseRecognitionContent('Вот результат: {"dish":"Суп"} — готово'), { dish: "Суп" });
  assert.throws(
    () => parseRecognitionContent("not json at all"),
    (error: unknown) => error instanceof HttpError && error.code === "VISION_BAD_RESPONSE",
  );
});

await test("normalizeRecognition: суммы считаются по компонентам, а не берутся у модели", () => {
  const result = normalizeRecognition({
    dish: "Щи с бородинским хлебом",
    emoji: "🥘",
    items: [
      { name: "щи", grams: 200, kcal: 50, protein: 3, fat: 2, carbs: 6 },
      { name: "бородинский хлеб", grams: 50, kcal: 115, protein: 3, fat: 1, carbs: 24 },
    ],
    grams: 999,
    kcal: 9999,
    confidence: "high",
  });
  assert.equal(result.grams, 250);
  assert.equal(result.kcal, 165);
  assert.equal(result.protein, 6);
  assert.equal(result.fat, 3);
  assert.equal(result.carbs, 30);
  assert.equal(result.emoji, "🥘");
  assert.equal(result.confidence, "high");
  assert.equal(result.components.length, 2);
  assert.equal(result.per100.kcal, 66);
  assert.equal(result.per100.protein, 2.4);
  assert.equal(result.per100.fat, 1.2);
  assert.equal(result.per100.carbs, 12);
});

await test("normalizeRecognition: одно блюдо без items и эмодзи-фолбэк", () => {
  const result = normalizeRecognition({
    dish: "Гречка с куриной грудкой",
    grams: "250,5",
    kcal: "320",
    protein: "28,5",
    fat: 6,
    carbs: "35",
    confidence: "высокая",
  });
  assert.equal(result.grams, 250.5);
  assert.equal(result.kcal, 320);
  assert.equal(result.protein, 28.5);
  assert.equal(result.components.length, 1);
  assert.equal(result.emoji, "🍗");
  assert.equal(result.confidence, "high");
});

await test("normalizeRecognition: пустой ответ и отсутствие еды — 422 NO_FOOD", () => {
  for (const raw of [{}, { dish: "", items: [], grams: 0, kcal: 0 }, { dish: "что-то", items: [] }]) {
    assert.throws(
      () => normalizeRecognition(raw),
      (error: unknown) => error instanceof HttpError && error.status === 422 && error.code === "NO_FOOD",
    );
  }
  assert.throws(
    () => normalizeRecognition(null),
    (error: unknown) => error instanceof HttpError && error.code === "VISION_BAD_RESPONSE",
  );
});

await test("normalizeRecognition: некорректные компоненты отбрасываются, значения ограничиваются", () => {
  const result = normalizeRecognition({
    dish: "  Салат   с томатами\n",
    emoji: "not-an-emoji",
    items: [
      { name: "", grams: 100, kcal: 100 },
      { name: "томаты", grams: -5, kcal: 10 },
      { name: "масло", grams: 10, kcal: 90, protein: -5, fat: 999, carbs: 0 },
      null,
    ],
    confidence: "low",
  });
  assert.equal(result.dish, "Салат с томатами");
  assert.equal(result.components.length, 1);
  assert.equal(result.components[0].name, "масло");
  assert.equal(result.components[0].protein, 0);
  assert.equal(result.components[0].fat, 600);
  assert.equal(result.emoji, "🥗");
  assert.equal(result.confidence, "low");
});

await test("fallbackEmoji подбирает эмодзи по русским названиям", () => {
  assert.equal(fallbackEmoji("Борщ"), "🍲");
  assert.equal(fallbackEmoji("Что-то непонятное"), "🍽️");
  assert.equal(fallbackEmoji("Обед", [{ name: "пицца" }]), "🍕");
});

await test("recognizeFood отклоняет не-картинку до обращения к GigaChat", async () => {
  await assert.rejects(
    () =>
      recognizeFood(
        { image: `not-a-data-url-${"x".repeat(100)}` },
        { env: { GIGACHAT_API_KEY: "test" } },
      ),
    (error: unknown) => error instanceof HttpError && error.status === 400 && error.code === "PHOTO_FORMAT",
  );
  await assert.rejects(
    () => recognizeFood({ image: "" }, { env: { GIGACHAT_API_KEY: "test" } }),
    (error: unknown) => error instanceof HttpError && error.code === "PHOTO_REQUIRED",
  );
});

await test("recognizeFood: без ключа — понятная ошибка 503", async () => {
  const jpegBytes = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
    Buffer.alloc(96, 0),
  ]);
  const jpeg = jpegBytes.toString("base64");
  await assert.rejects(
    () => recognizeFood({ image: `data:image/jpeg;base64,${jpeg}` }, { env: {} }),
    (error: unknown) =>
      error instanceof HttpError && error.status === 503 && error.code === "VISION_NOT_CONFIGURED",
  );
});
