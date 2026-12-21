/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/require-await */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildInitData } from "./auth.ts";
import { createAppServer } from "./http-app.ts";
import { normalizeBarcode } from "./products.ts";
import { JsonStore } from "./store.ts";
import type { ProductLookup, StoredProduct } from "./types.ts";
import type { RecognitionResult } from "./vision.ts";

const token = "123456789:TEST_TOKEN_FOR_INTEGRATION";
const now = new Date("2026-12-21T12:00:00.000Z");
const nowSec = Math.floor(now.getTime() / 1000);
const allowed = new Set([42]);

let root = "";
let publicDir = "";
let secretFile = "";
let store: JsonStore;
let server: ReturnType<typeof createAppServer>;
let base = "";
let lookupCalls: Array<{
  code: unknown;
  custom: Readonly<Record<string, StoredProduct>>;
}> = [];
let sharedCalls: Array<{ code: string; product: StoredProduct }> = [];
let recognizeCalls = 0;

const auth42 = buildInitData(
  token,
  { id: 42, first_name: "Тимур", username: "tester" },
  { authDate: nowSec },
);
const authStranger = buildInitData(
  token,
  { id: 43, first_name: "Чужой" },
  { authDate: nowSec },
);

const recognitionFixture: RecognitionResult = {
  dish: "Сырники",
  emoji: "🍰",
  grams: 200,
  kcal: 340,
  protein: 18,
  fat: 12,
  carbs: 40,
  per100: { kcal: 170, protein: 9, fat: 6, carbs: 20 },
  confidence: "medium",
  components: [
    { name: "сырники", grams: 200, kcal: 340, protein: 18, fat: 12, carbs: 40 },
  ],
};

function headers(initData?: string, json = true): Record<string, string> {
  const result: Record<string, string> = {};
  if (json) result["Content-Type"] = "application/json";
  if (initData) result["X-Telegram-Init-Data"] = initData;
  return result;
}

async function api(
  method: string,
  route: string,
  options: { initData?: string; body?: unknown } = {},
): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: headers(options.initData ?? auth42, options.body !== undefined),
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, json };
}

async function setup(): Promise<void> {
  root = await mkdtemp(path.join(os.tmpdir(), "gf-calorie-test-"));
  publicDir = path.join(root, "public");
  await mkdir(path.join(publicDir, "assets"), { recursive: true });
  await writeFile(
    path.join(publicDir, "index.html"),
    "<!doctype html><title>Test</title><h1>GigaFlow</h1>",
  );
  await writeFile(path.join(publicDir, "app.js"), "console.log('ok');");
  await writeFile(
    path.join(publicDir, "assets", "logo.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
  );
  secretFile = path.join(root, "secret.txt");
  await writeFile(secretFile, "TOP SECRET");
  store = new JsonStore(path.join(root, "data"), () => now);

  server = createAppServer({
    store,
    publicDir,
    botToken: token,
    allowedIds: allowed,
    now: () => now,
    maxAuthAgeSeconds: 3600,
    recognitionHourlyLimit: 2,
    recognize: async () => {
      recognizeCalls += 1;
      return recognitionFixture;
    },
    lookupBarcode: async (code, custom) => {
      lookupCalls.push({ code, custom });
      const normalized = normalizeBarcode(code);
      if (custom[normalized]) {
        const own = custom[normalized];
        return {
          found: true,
          code: normalized,
          name: own.name,
          per100: own.per100,
          hasNutrition: true,
          needsNutrition: false,
          source: "custom",
        } satisfies ProductLookup;
      }
      if (normalized === "4607004893568") {
        return {
          found: true,
          code: normalized,
          name: "Сыр «Баварский»",
          brand: "Грюнландер",
          per100: { kcal: 325, protein: 25, fat: 25, carbs: 0 },
          hasNutrition: true,
          needsNutrition: false,
          servingGrams: 180,
          source: "openfoodfacts",
        };
      }
      return { found: false, code: normalized };
    },
    rememberBarcodeProduct: async (code, product) => {
      sharedCalls.push({ code, product });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
}

async function teardown(): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
}

await setup();

await test("health доступен без авторизации, API требует initData и allowlist", async () => {
  const health = await api("GET", "/miniapp/api/health", { initData: "" });
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);

  const missing = await api("GET", "/miniapp/api/bootstrap", { initData: "" });
  assert.equal(missing.status, 401);
  assert.equal(missing.json.error.code, "AUTH_MISSING");

  const invalid = await api("GET", "/miniapp/api/bootstrap", {
    initData: "user=%7B%7D&hash=00",
  });
  assert.equal(invalid.status, 401);
  assert.equal(invalid.json.error.code, "AUTH_INVALID");

  const stranger = await api("GET", "/miniapp/api/bootstrap", {
    initData: authStranger,
  });
  assert.equal(stranger.status, 403);
  assert.equal(stranger.json.error.code, "NOT_ALLOWED");
});

await test("онбординг: профиль и норма сохраняются и возвращаются в bootstrap", async () => {
  const first = await api("GET", "/miniapp/api/bootstrap?date=2026-12-21");
  assert.equal(first.status, 200);
  assert.equal(first.json.user.id, 42);
  assert.equal(first.json.user.firstName, "Тимур");
  assert.equal(first.json.profile, null);
  assert.equal(first.json.targets, null);
  assert.deepEqual(first.json.day, {
    date: "2026-12-21",
    entries: [],
    totals: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
  });
  assert.ok(first.json.commonFoods.length >= 15);

  const badProfile = await api("PUT", "/miniapp/api/profile", {
    body: { sex: "male", age: 5 },
  });
  assert.equal(badProfile.status, 400);
  assert.match(badProfile.json.error.message, /пол|цель|активность|возраст/);

  const profilePayload = {
    sex: "male",
    age: 30,
    heightCm: 175,
    weightKg: 70,
    goal: "lose",
    activity: "moderate",
    targetWeightKg: 65,
  };
  const saved = await api("PUT", "/miniapp/api/profile", {
    body: profilePayload,
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.profile.age, 30);
  assert.equal(saved.json.profile.targetWeightKg, 65);
  assert.equal(saved.json.targets.kcal, 2170);
  assert.equal(saved.json.targets.proteinG, 126);

  const again = await api("GET", "/miniapp/api/bootstrap?date=2026-12-21");
  assert.equal(again.json.profile.sex, "male");
  assert.equal(again.json.targets.kcal, 2170);
  assert.equal(again.json.profile.createdAt, now.toISOString());
});

let createdId = "";

await test("дневник: добавление, пересчёт порции, статистика и удаление", async () => {
  const added = await api("POST", "/miniapp/api/diary/entries", {
    body: {
      date: "2026-12-21",
      type: "breakfast",
      name: "  Яйцо   куриное ",
      grams: 110,
      per100: { kcal: 155, protein: 13, fat: 11, carbs: 1.1 },
      source: "manual",
      emoji: "🥚",
    },
  });
  assert.equal(added.status, 201);
  assert.equal(added.json.entry.name, "Яйцо куриное");
  assert.equal(added.json.entry.totals.kcal, 171);
  assert.equal(added.json.entry.totals.protein, 14.3);
  assert.equal(added.json.day.entries.length, 1);
  assert.equal(added.json.day.totals.kcal, 171);
  createdId = added.json.entry.id;
  assert.ok(createdId.length > 10);

  const invalid = await api("POST", "/miniapp/api/diary/entries", {
    body: {
      date: "2026-12-21",
      type: "breakfast",
      name: "Ошибка",
      grams: 0,
      per100: { kcal: 100 },
      source: "manual",
    },
  });
  assert.equal(invalid.status, 400);
  assert.match(invalid.json.error.message, /порцию/);

  const patched = await api("PATCH", "/miniapp/api/diary/entries", {
    body: { date: "2026-12-21", id: createdId, grams: 55, type: "lunch" },
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.entry.type, "lunch");
  assert.equal(patched.json.entry.grams, 55);
  assert.equal(patched.json.entry.totals.kcal, 85);
  assert.equal(patched.json.entry.totals.protein, 7.2);
  assert.ok(patched.json.entry.updatedAt);

  const day = await api("GET", "/miniapp/api/diary?date=2026-12-21");
  assert.equal(day.status, 200);
  assert.equal(day.json.totals.kcal, 85);
  assert.equal(day.json.entries[0].type, "lunch");
  assert.equal(day.json.targets.kcal, 2170);

  const stats = await api("GET", "/miniapp/api/stats?end=2026-12-21&days=3");
  assert.equal(stats.status, 200);
  assert.equal(stats.json.days.length, 3);
  assert.equal(stats.json.days[0].date, "2026-12-19");
  assert.equal(stats.json.days[2].date, "2026-12-21");
  assert.equal(stats.json.days[2].kcal, 85);
  assert.equal(stats.json.days[2].count, 1);
  assert.equal(stats.json.days[1].count, 0);
  assert.equal(stats.json.targets.kcal, 2170);

  const missingPatch = await api("PATCH", "/miniapp/api/diary/entries", {
    body: { date: "2026-12-21", id: "no-such-id", grams: 100 },
  });
  assert.equal(missingPatch.status, 404);
  assert.equal(missingPatch.json.error.code, "ENTRY_NOT_FOUND");
});

await test("штрихкоды: поиск, сохранение своего продукта и приоритет пользовательских данных", async () => {
  lookupCalls = [];
  const found = await api("GET", "/miniapp/api/products/barcode/4607004893568");
  assert.equal(found.status, 200);
  assert.equal(found.json.found, true);
  assert.equal(found.json.name, "Сыр «Баварский»");
  assert.equal(lookupCalls.length, 1);
  assert.equal(lookupCalls[0].code, "4607004893568");

  const notFound = await api(
    "GET",
    "/miniapp/api/products/barcode/4600000000099",
  );
  assert.equal(notFound.status, 200);
  assert.equal(notFound.json.found, false);

  const invalid = await api("GET", "/miniapp/api/products/barcode/123");
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.code, "BAD_BARCODE");

  sharedCalls = [];
  const saved = await api("POST", "/miniapp/api/products/custom", {
    body: {
      barcode: "4607004893568",
      name: "Мой сыр",
      brand: "Домашний",
      per100: { kcal: 300, protein: 20, fat: 23, carbs: 1 },
    },
  });
  assert.equal(saved.status, 201);
  assert.equal(saved.json.product.code, "4607004893568");
  assert.equal(saved.json.product.name, "Мой сыр");
  assert.equal(sharedCalls.length, 1);
  assert.equal(sharedCalls[0]?.code, "4607004893568");
  assert.equal(sharedCalls[0]?.product.name, "Мой сыр");

  lookupCalls = [];
  const own = await api("GET", "/miniapp/api/products/barcode/4607004893568");
  assert.equal(own.status, 200);
  assert.equal(own.json.source, "custom");
  assert.equal(own.json.name, "Мой сыр");
  assert.deepEqual(own.json.per100, {
    kcal: 300,
    protein: 20,
    fat: 23,
    carbs: 1,
  });
  assert.equal(lookupCalls.length, 1);
  assert.ok(lookupCalls[0].custom["4607004893568"]);

  const badProduct = await api("POST", "/miniapp/api/products/custom", {
    body: { name: "Без калорий", per100: {} },
  });
  assert.equal(badProduct.status, 400);
  assert.equal(
    sharedCalls.length,
    1,
    "блюдо без штрихкода не попадает в общий каталог",
  );
});

await test("мои блюда: ручное блюдо сохраняется, обновляется по названию и приходит в bootstrap", async () => {
  const created = await api("POST", "/miniapp/api/products/custom", {
    body: {
      name: "Гречка с курицей",
      per100: { kcal: 120, protein: 7, fat: 3, carbs: 15 },
      defaultGrams: 150,
    },
  });
  assert.equal(created.status, 201);
  assert.match(created.json.product.code, /^manual:/);

  const updated = await api("POST", "/miniapp/api/products/custom", {
    body: {
      name: "  Гречка   с курицей ",
      per100: { kcal: 130, protein: 8, fat: 4, carbs: 14 },
      defaultGrams: 180,
    },
  });
  assert.equal(updated.status, 201);
  assert.equal(updated.json.product.code, created.json.product.code);
  assert.equal(updated.json.product.name, "Гречка с курицей");

  const bootstrap = await api("GET", "/miniapp/api/bootstrap?date=2026-12-21");
  const savedFoods = (
    bootstrap.json as {
      savedFoods: Array<{
        id: string;
        name: string;
        defaultGrams: number;
        per100: Record<string, number>;
      }>;
    }
  ).savedFoods;
  const saved = savedFoods.find(
    (food) => food.id === created.json.product.code,
  );
  assert.ok(saved);
  assert.equal(saved.name, "Гречка с курицей");
  assert.equal(saved.defaultGrams, 180);
  assert.deepEqual(saved.per100, { kcal: 130, protein: 8, fat: 4, carbs: 14 });
  assert.equal(
    savedFoods.some((food) => food.id === "4607004893568"),
    false,
  );
});

await test("распознавание по фото: проксирует результат, проверяет запрос и лимит", async () => {
  recognizeCalls = 0;
  const noPhoto = await api("POST", "/miniapp/api/recognize", {
    body: { image: "" },
  });
  assert.equal(noPhoto.status, 400);
  assert.equal(noPhoto.json.error.code, "PHOTO_REQUIRED");
  assert.equal(recognizeCalls, 0);

  const fakeImage = `data:image/jpeg;base64,${Buffer.alloc(128, 0xff).toString("base64")}`;
  const first = await api("POST", "/miniapp/api/recognize", {
    body: { image: fakeImage, hint: "сырники со сметаной" },
  });
  assert.equal(first.status, 200);
  assert.equal(first.json.dish, "Сырники");
  assert.equal(first.json.kcal, 340);
  assert.equal(first.json.components.length, 1);
  assert.equal(recognizeCalls, 1);

  const second = await api("POST", "/miniapp/api/recognize", {
    body: { image: fakeImage },
  });
  assert.equal(second.status, 200);
  const third = await api("POST", "/miniapp/api/recognize", {
    body: { image: fakeImage },
  });
  assert.equal(third.status, 429);
  assert.equal(third.json.error.code, "RECOGNITION_RATE_LIMIT");
  assert.equal(recognizeCalls, 2);
});

await test("удаление записи очищает день, повторное удаление — 404", async () => {
  const deleted = await api(
    "DELETE",
    `/miniapp/api/diary/entries?date=2026-12-21&id=${encodeURIComponent(createdId)}`,
  );
  assert.equal(deleted.status, 200);
  assert.equal(deleted.json.day.entries.length, 0);
  assert.equal(deleted.json.day.totals.kcal, 0);
  const again = await api(
    "DELETE",
    `/miniapp/api/diary/entries?date=2026-12-21&id=${encodeURIComponent(createdId)}`,
  );
  assert.equal(again.status, 404);
});

await test("статика: index с CSP, редирект без слэша, MIME и защита от обхода пути", async () => {
  const index = await fetch(`${base}/miniapp/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get("content-type") ?? "", /text\/html/);
  const csp = index.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors[^;]*https:\/\/web\.telegram\.org/);
  assert.match(await index.text(), /GigaFlow/);

  const head = await fetch(`${base}/miniapp/app.js`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.match(head.headers.get("content-type") ?? "", /javascript/);
  assert.equal(await head.text(), "");

  const svg = await fetch(`${base}/miniapp/assets/logo.svg`);
  assert.equal(svg.status, 200);
  assert.match(svg.headers.get("content-type") ?? "", /image\/svg\+xml/);
  assert.match(svg.headers.get("cache-control") ?? "", /max-age=86400/);

  const redirect = await fetch(`${base}/miniapp?x=1`, { redirect: "manual" });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), "/miniapp/?x=1");

  const traversal = await fetch(
    `${base}/miniapp/%2e%2e/${encodeURIComponent("secret.txt")}`,
  );
  assert.equal(traversal.status, 404);
  assert.doesNotMatch(await traversal.text(), /TOP SECRET/);

  const doubleEncoded = await fetch(`${base}/miniapp/..%2f..%2fsecret.txt`);
  assert.equal(doubleEncoded.status, 404);
  assert.doesNotMatch(await doubleEncoded.text(), /TOP SECRET/);

  const unknown = await api("GET", "/miniapp/api/nope");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, "NOT_FOUND");
});

await test("Authorization: tma <initData> тоже принимается", async () => {
  const response = await fetch(
    `${base}/miniapp/api/bootstrap?date=2026-12-21`,
    {
      headers: { Authorization: `tma ${auth42}` },
    },
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as { user: { id: number } };
  assert.equal(body.user.id, 42);
});

await teardown();
