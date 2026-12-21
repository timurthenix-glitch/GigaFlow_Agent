/* eslint-disable @typescript-eslint/no-base-to-string, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/require-await */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError } from "./errors.ts";
import {
  ProductService,
  normalizeBarcode,
  parseBarcodeListHtml,
  parseOpenFoodFactsProduct,
  parsePer100FromNutriments,
} from "./products.ts";

function offPayload(overrides: Record<string, unknown> = {}) {
  return {
    status: 1,
    product: {
      code: "4607004893568",
      product_name_ru: "Сыр «Баварский»",
      brands: "Грюнландер",
      quantity: "180 г",
      image_front_small_url: "https://images.openfoodfacts.org/images/products/460/700/489/3568/front_ru.100.jpg",
      nutriments: {
        "energy-kcal_100g": 325,
        proteins_100g: 25,
        fat_100g: 25,
        carbohydrates_100g: 0,
      },
      ...overrides,
    },
  };
}

await test("OFF: полноценный продукт с КБЖУ", () => {
  const result = parseOpenFoodFactsProduct(offPayload(), "4607004893568");
  assert.ok(result);
  assert.equal(result.found, true);
  assert.equal(result.name, "Сыр «Баварский»");
  assert.equal(result.brand, "Грюнландер");
  assert.equal(result.servingGrams, 180);
  assert.deepEqual(result.per100, { kcal: 325, protein: 25, fat: 25, carbs: 0 });
  assert.equal(result.hasNutrition, true);
  assert.equal(result.needsNutrition, false);
  assert.equal(result.partialNutrition, false);
  assert.equal(result.source, "openfoodfacts");
  assert.match(result.imageUrl ?? "", /^https:\/\/images\.openfoodfacts\.org\//);
});

await test("OFF: энергия в кДж конвертируется, неполные БЖУ дополняются нулями", () => {
  const parsed = parsePer100FromNutriments({
    "energy-kj_100g": 920,
    proteins_100g: 5,
    carbohydrates_100g: 12,
  });
  assert.ok(parsed);
  assert.equal(parsed.per100.kcal, 219.9);
  assert.equal(parsed.per100.protein, 5);
  assert.equal(parsed.per100.fat, 0);
  assert.equal(parsed.per100.carbs, 12);
  assert.equal(parsed.partial, true);
  assert.equal(parsePer100FromNutriments({ proteins_100g: 5 }), null);
  assert.equal(parsePer100FromNutriments(null), null);
});

await test("OFF: продукт без КБЖУ помечается как needsNutrition", () => {
  const result = parseOpenFoodFactsProduct(offPayload({ nutriments: {} }), "4607004893568");
  assert.ok(result);
  assert.equal(result.found, true);
  assert.equal(result.needsNutrition, true);
  assert.equal(result.hasNutrition, false);
  assert.equal(result.per100, null);
});

await test("OFF: неопознанный ответ и небезопасные картинки", () => {
  assert.equal(parseOpenFoodFactsProduct({ status: 0 }, "1"), null);
  assert.equal(parseOpenFoodFactsProduct(offPayload({ product_name_ru: "", product_name: "" }), "1"), null);
  const unsafe = parseOpenFoodFactsProduct(
    offPayload({ image_front_small_url: "http://evil.example/x.jpg" }),
    "4607004893568",
  );
  assert.equal(unsafe?.imageUrl, null);
  const otherHost = parseOpenFoodFactsProduct(
    offPayload({ image_front_small_url: "https://images.openfoodfacts.org.evil.example/x.jpg" }),
    "4607004893568",
  );
  assert.equal(otherHost?.imageUrl, null);
});

await test("barcode-list.ru: название из h1 или title, сущности и пробелы", () => {
  const html = [
    "<html><head><title>Сыр полутвердый Grunlander, БАВАРСКИЙ флоупак 180г - Штрих-код: 4607004893568</title></head>",
    '<body><h1 class="pageTitle">Сыр полутвердый &laquo;Grunlander&raquo;, БАВАРСКИЙ флоупак 180г - Штрих-код: 4607004893568</h2></body></html>',
  ].join("");
  assert.equal(
    parseBarcodeListHtml(html, "4607004893568"),
    "Сыр полутвердый «Grunlander», БАВАРСКИЙ флоупак 180г",
  );
  assert.equal(parseBarcodeListHtml("<title>Ничего не найдено</title>", "1"), null);
  assert.equal(parseBarcodeListHtml("<title>Поиск:4600000000099</title>", "4600000000099"), null);
  assert.equal(
    parseBarcodeListHtml('<h1 class="pageTitle">Поиск:4600000000099</h2>', "4600000000099"),
    null,
  );
  assert.equal(parseBarcodeListHtml("<html></html>", "1"), null);
  assert.equal(
    parseBarcodeListHtml("<title>Молоко &amp; сливки - Штрих-код: 4600000000001</title>", "4600000000001"),
    "Молоко & сливки",
  );
});

await test("normalizeBarcode принимает 8–14 цифр и чистит пробелы", () => {
  assert.equal(normalizeBarcode(" 460 700-4893568 "), "4607004893568");
  assert.equal(normalizeBarcode("12345678"), "12345678");
  assert.throws(() => normalizeBarcode("1234567"), (e: unknown) => e instanceof HttpError && e.code === "BAD_BARCODE");
  assert.throws(() => normalizeBarcode("4607004893568x"), /8 до 14 цифр/);
  assert.throws(() => normalizeBarcode(null), /8 до 14 цифр/);
});

function fakeFetch(routes: Record<string, () => Response | Promise<Response>>, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    for (const [needle, make] of Object.entries(routes)) {
      if (url.includes(needle)) return make();
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

const jsonResponse = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const htmlResponse = (html: string) => new Response(html, { status: 200, headers: { "Content-Type": "text/html" } });

await test("ProductService: OFF с КБЖУ, кэш и пользовательский продукт", async () => {
  let calls = 0;
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: (async (input: string | URL | Request) => {
      calls += 1;
      const url = String(input);
      if (url.includes("openfoodfacts")) return jsonResponse(offPayload());
      return new Response("", { status: 404 });
    }) as typeof fetch,
  });
  const first = await service.lookup("4607004893568");
  assert.equal(first.found, true);
  assert.equal(first.per100?.kcal, 325);
  assert.equal(calls, 1);
  const second = await service.lookup("4607004893568");
  assert.equal(second.name, "Сыр «Баварский»");
  assert.equal(calls, 1, "повторный запрос должен браться из кэша");

  const custom = {
    "4607004893568": {
      code: "4607004893568",
      name: "Мой сыр",
      per100: { kcal: 300, protein: 20, fat: 23, carbs: 1 },
      createdAt: "2026-12-21T00:00:00.000Z",
      updatedAt: "2026-12-21T00:00:00.000Z",
    },
  };
  const own = await service.lookup("4607004893568", custom);
  assert.equal(own.name, "Мой сыр");
  assert.equal(own.source, "custom");
  assert.equal(calls, 1, "свой продукт не должен ходить в сеть");
});

await test("ProductService: OFF 404 → barcode-list.ru даёт название без КБЖУ", async () => {
  const calls: string[] = [];
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: fakeFetch(
      {
        "openfoodfacts.org": () => new Response("{}", { status: 404 }),
        "barcode-list.ru": () =>
          htmlResponse("<title>Гречка Увелка 800г - Штрих-код: 4602248009492</title>"),
      },
      calls,
    ),
  });
  const result = await service.lookup("4602248009492");
  assert.equal(result.found, true);
  assert.equal(result.name, "Гречка Увелка 800г");
  assert.equal(result.needsNutrition, true);
  assert.equal(result.hasNutrition, false);
  assert.equal(result.source, "barcode-list");
  assert.deepEqual(
    calls.map((url) => new URL(url).hostname),
    [
      "world.openfoodfacts.org",
      "xn----7sbabas4ajkhfocclk9d3cvfsa.xn--p1ai",
      "supergraph.metro-cc.ru",
      "barcode-list.ru",
    ],
  );
});

await test("ProductService: проверенная карточка находит продукт, которого нет в открытых базах", async () => {
  const calls: string[] = [];
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: fakeFetch(
      {
        "openfoodfacts.org": () => new Response("{}", { status: 404 }),
      },
      calls,
    ),
  });
  const result = await service.lookup("4606791006519");
  assert.equal(result.found, true);
  assert.equal(result.name, "Кола без сахара");
  assert.equal(result.brand, "FUN UP");
  assert.deepEqual(result.per100, { kcal: 0.4, protein: 0, fat: 0, carbs: 0 });
  assert.equal(result.hasNutrition, true);
  assert.equal(result.needsNutrition, false);
  assert.equal(result.source, "national-catalog");
  assert.deepEqual(
    calls.map((url) => new URL(url).hostname),
    ["world.openfoodfacts.org"],
    "при наличии проверенной карточки не нужно ждать медленный barcode-list.ru",
  );
});

await test("ProductService: OFF без КБЖУ дополняется названием с barcode-list.ru", async () => {
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: fakeFetch({
      "openfoodfacts.org": () =>
        jsonResponse(offPayload({ product_name_ru: "", product_name: "", generic_name_ru: "", generic_name: "", product_name_en: "", generic_name_en: "" })),
      "barcode-list.ru": () => htmlResponse("<title>Молоко 3,2% 1л - Штрих-код: 4600000000001</title>"),
    }),
  });
  const missingKcal = {
    status: 1,
    product: {
      product_name_ru: "Молоко",
      nutriments: {},
    },
  };
  const service2 = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: fakeFetch({
      "openfoodfacts.org": () => jsonResponse(missingKcal),
      "barcode-list.ru": () => htmlResponse("<title>Молоко отборное 3,2% - Штрих-код: 4600000000002</title>"),
    }),
  });
  void service;
  const result = await service2.lookup("4600000000002");
  assert.equal(result.found, true);
  assert.equal(result.needsNutrition, true);
  assert.equal(result.name, "Молоко отборное 3,2%");
  assert.equal(result.source, "openfoodfacts");
});

await test("ProductService: ничего не найдено → found:false, ошибки сети не роняют запрос", async () => {
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: (async () => {
      throw new TypeError("network down");
    }) as typeof fetch,
  });
  const result = await service.lookup("4600000000099");
  assert.equal(result.found, false);
  assert.equal(result.code, "4600000000099");
});

await test("ProductService: неверный штрихкод — 400 BAD_BARCODE", async () => {
  const service = new ProductService({ barcodeListMinIntervalMs: 0, fetchImpl: fakeFetch({}) });
  await assert.rejects(
    () => service.lookup("123"),
    (error: unknown) => error instanceof HttpError && error.status === 400 && error.code === "BAD_BARCODE",
  );
});
