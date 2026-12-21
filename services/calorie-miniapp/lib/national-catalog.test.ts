/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/require-await */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseNationalCatalogProduct,
  parseNationalCatalogSearch,
} from "./national-catalog.ts";
import { ProductService } from "./products.ts";

const CODE = "4606791006526";

function page(
  code: string,
  name: string,
  rows: Array<[string, string]>,
): string {
  return [
    "<html><body>",
    `<h1>${name}</h1>`,
    `<div class="bcTarget" gtin="${code}"></div>`,
    "<table>",
    ...rows.map(
      ([label, value]) => `<tr><th>${label}</th><td>${value}</td></tr>`,
    ),
    "</table></body></html>",
  ].join("");
}

await test("Национальный каталог: поиск находит карточку ровно по штрихкоду", () => {
  const html = [
    '<div class="catalog__grid-view">',
    '<div><a href="https://национальный-каталог.рф/product/4600000000001-other"><img alt=""></a></div>',
    '<div class="catalog__grid-view__item">',
    `<a href="https://национальный-каталог.рф/product/${CODE}-ru-kola-3"><img alt="Кола"></a>`,
    `<div class="products-slider__item__name"><a href="https://национальный-каталог.рф/product/${CODE}-ru-kola-3" class="link-gray">Напиток «Кола». <span class="text-color_fade">FUN UP</span></a></div>`,
    "</div></div>",
  ].join("");
  const hit = parseNationalCatalogSearch(html, CODE);
  assert.ok(hit);
  assert.equal(hit.name, "Напиток «Кола».");
  assert.equal(hit.brand, "FUN UP");
  assert.match(
    hit.url,
    /xn----7sbabas4ajkhfocclk9d3cvfsa\.xn--p1ai\/product\/4606791006526-/,
  );
  assert.equal(parseNationalCatalogSearch(html, "4606791006519"), null);
  assert.equal(parseNationalCatalogSearch("<html></html>", CODE), null);
});

await test("Национальный каталог: полные КБЖУ с точными значениями и брендом", () => {
  const html = page(CODE, "Сервелат «Большой формат»", [
    ["Товарный знак", '"Вкусвилл"'],
    ["Единица измерения белков, жиров, углеводов", "г/100г"],
    ["Белки, количество, Точное значение", "15,6"],
    ["Жиры, количество, Точное значение", "10,4"],
    ["Углеводы, количество, Точное значение", "11,8"],
    ["Единица измерения энергетической ценности, ккал", "ккал/100г"],
    ["Энергетическая ценность, ккал, Точное значение", "203,2"],
    ["Энергетическая ценность, кДж, Точное значение", "850,6"],
  ]);
  const result = parseNationalCatalogProduct(html, CODE);
  assert.ok(result);
  assert.equal(result.name, "Сервелат «Большой формат»");
  assert.equal(result.brand, "Вкусвилл");
  assert.deepEqual(result.per100, {
    kcal: 203.2,
    protein: 15.6,
    fat: 10.4,
    carbs: 11.8,
  });
  assert.equal(result.hasNutrition, true);
  assert.equal(result.partialNutrition, false);
});

await test("Национальный каталог: КБЖУ на 100 мл, недостающие БЖУ помечаются partial", () => {
  const html = page(CODE, "Напиток «Кола без сахара»", [
    ["Товарный знак", "FUN UP"],
    ["Энергетическая ценность, ккал/100мл", "0,4"],
    ["Количество углеводов, г/100 мл", "0.0"],
  ]);
  const result = parseNationalCatalogProduct(html, CODE);
  assert.ok(result);
  assert.deepEqual(result.per100, { kcal: 0.4, protein: 0, fat: 0, carbs: 0 });
  assert.equal(result.hasNutrition, true);
  assert.equal(result.partialNutrition, true);
});

await test("Национальный каталог: калории считаются по БЖУ, если их нет в карточке", () => {
  const html = page(CODE, "Молоко 3,2%", [
    ["Товарный знак", "Отсутствует"],
    ["Жиры, г/100г", "3,2"],
    ["Белки, г/100г", "3"],
    ["Углеводы, г/100г", "4,7"],
  ]);
  const result = parseNationalCatalogProduct(html, CODE);
  assert.ok(result);
  assert.equal(result.brand, null);
  assert.equal(result.per100?.kcal, 59.6);
  assert.equal(result.per100?.protein, 3);
  assert.equal(result.per100?.fat, 3.2);
  assert.equal(result.per100?.carbs, 4.7);
  assert.equal(result.hasNutrition, true);
  assert.equal(result.partialNutrition, true);
});

await test("Национальный каталог: данные на порцию не принимаются за 100 г; чужой штрихкод отбрасывается", () => {
  const portion = page(CODE, "Набор", [
    ["Единица измерения белков, жиров, углеводов", "г/порция"],
    ["Белки, количество, Точное значение", "5"],
    ["Жиры, количество, Точное значение", "3"],
    ["Углеводы, количество, Точное значение", "10"],
    ["Единица измерения энергетической ценности, ккал", "ккал/порция"],
    ["Энергетическая ценность, ккал, Точное значение", "100"],
  ]);
  const result = parseNationalCatalogProduct(portion, CODE);
  assert.ok(result);
  assert.equal(result.hasNutrition, false);
  assert.equal(result.per100, null);
  assert.equal(parseNationalCatalogProduct(portion, "4600000000001"), null);
});

function catalogFetch(
  code: string,
  productHtml: string,
  calls: string[] = [],
): typeof fetch {
  const searchHtml = `<div class="catalog__grid-view__item"><a href="https://национальный-каталог.рф/product/${code}-ru-tovar"><img alt=""></a><div><a href="https://национальный-каталог.рф/product/${code}-ru-tovar" class="link-gray">${/^<html><body><h1>([^<]+)<\/h1>/.exec(productHtml)?.[1] ?? "Товар"} <span class="text-color_fade">FUN UP</span></a></div></div>`;
  return (async (input: string | URL | Request) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    calls.push(url);
    if (url.includes("openfoodfacts.org"))
      return new Response("{}", { status: 404 });
    if (url.includes("/search/?q="))
      return new Response(searchHtml, { status: 200 });
    if (url.includes(`/product/${code}-`))
      return new Response(productHtml, { status: 200 });
    return new Response("", { status: 404 });
  }) as typeof fetch;
}

await test("ProductService: Национальный каталог автоматически находит товар с КБЖУ", async () => {
  const code = "4603735707457";
  const calls: string[] = [];
  const productHtml = page(code, "Молоко 3,2%", [
    ["Товарный знак", "Серафимовские молочные продукты"],
    ["Жиры, г/100г", "3,2"],
    ["Белки, г/100г", "3"],
    ["Углеводы, г/100г", "4,7"],
  ]);
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: catalogFetch(code, productHtml, calls),
  });
  const result = await service.lookup(code);
  assert.equal(result.found, true);
  assert.equal(result.name, "Молоко 3,2%");
  assert.equal(result.brand, "Серафимовские молочные продукты");
  assert.deepEqual(result.per100, {
    kcal: 59.6,
    protein: 3,
    fat: 3.2,
    carbs: 4.7,
  });
  assert.equal(result.hasNutrition, true);
  assert.equal(result.source, "national-catalog");
  assert.equal(
    calls.some((url) => url.includes("barcode-list.ru")),
    false,
    "если Национальный каталог дал КБЖУ, barcode-list.ru уже не нужен",
  );
});

await test("ProductService: Национальный каталог без КБЖУ даёт название, а не «не найден»", async () => {
  const code = "4606791006526";
  const calls: string[] = [];
  const productHtml = page(code, "Напиток «Кола»", [
    ["Товарный знак", "FUN UP"],
    ["Количество углеводов, г/100 мл", "10.5"],
  ]);
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    fetchImpl: catalogFetch(code, productHtml, calls),
  });
  const result = await service.lookup(code);
  assert.equal(result.found, true);
  assert.equal(result.name, "Напиток «Кола»");
  assert.equal(result.brand, "FUN UP");
  assert.equal(result.hasNutrition, false);
  assert.equal(result.needsNutrition, true);
  assert.equal(result.per100, null);
  assert.equal(result.source, "national-catalog");
});
