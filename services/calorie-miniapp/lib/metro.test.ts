/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/require-await */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMetroBarcodeResponse } from "./metro.ts";
import { ProductService } from "./products.ts";

const CODE = "4680017920605";

function payload(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      search: {
        products: {
          total: 1,
          products: [
            {
              name: "Молоко Эконива ультрапастеризованное 3.2%, 1л",
              barcodes: [CODE],
              manufacturer: { name: "ЭКОНИВА" },
              attributes: [
                { name: "Белки, г", text: "3" },
                { name: "Жиры, г", text: "3.2" },
                { name: "Углеводы, г", text: "4.7" },
                { name: "Энергетическая ценность, ккал/100 г", text: "60" },
              ],
              ...overrides,
            },
          ],
        },
      },
    },
  };
}

await test("METRO: товар находится по точному штрихкоду, КБЖУ из атрибутов", () => {
  const result = parseMetroBarcodeResponse(payload(), CODE);
  assert.ok(result);
  assert.equal(result.name, "Молоко Эконива ультрапастеризованное 3.2%, 1л");
  assert.equal(result.brand, "ЭКОНИВА");
  assert.deepEqual(result.per100, {
    kcal: 60,
    protein: 3,
    fat: 3.2,
    carbs: 4.7,
  });
  assert.equal(result.hasNutrition, true);
  assert.equal(result.partialNutrition, false);
  assert.equal(parseMetroBarcodeResponse(payload(), "4600000000000"), null);
  assert.equal(parseMetroBarcodeResponse({}, CODE), null);
});

await test("METRO: калории считаются по БЖУ, если атрибута энергии нет; данные на порцию не принимаются", () => {
  const noEnergy = payload({
    attributes: [
      { name: "Белки, г", text: "3" },
      { name: "Жиры, г", text: "3,2" },
      { name: "Углеводы, г", text: "4,7" },
    ],
  });
  const estimated = parseMetroBarcodeResponse(noEnergy, CODE);
  assert.ok(estimated);
  assert.equal(estimated.per100?.kcal, 59.6);
  assert.equal(estimated.hasNutrition, true);
  assert.equal(estimated.partialNutrition, true);

  const portion = payload({
    attributes: [
      { name: "Белки, г/порция", text: "5" },
      { name: "Жиры, г/порция", text: "3" },
      { name: "Углеводы, г/порция", text: "10" },
      { name: "Энергетическая ценность, ккал/порция", text: "100" },
    ],
  });
  const ignored = parseMetroBarcodeResponse(portion, CODE);
  assert.ok(ignored);
  assert.equal(ignored.hasNutrition, false);
  assert.equal(ignored.per100, null);
});

await test("ProductService: METRO подхватывает товар по штрихкоду, если OFF и Нацкаталог его не знают", async () => {
  const calls: string[] = [];
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    metroMinIntervalMs: 0,
    fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      calls.push(url);
      if (url === "https://supergraph.metro-cc.ru/graphql") {
        const rawBody = typeof init?.body === "string" ? init.body : "{}";
        const body = JSON.parse(rawBody) as {
          variables?: { code?: string };
        };
        assert.equal(body.variables?.code, CODE);
        return new Response(JSON.stringify(payload()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("", { status: 404 });
    }) as typeof fetch,
  });
  const result = await service.lookup(CODE);
  assert.equal(result.found, true);
  assert.equal(result.source, "metro");
  assert.equal(result.name, "Молоко Эконива ультрапастеризованное 3.2%, 1л");
  assert.deepEqual(result.per100, {
    kcal: 60,
    protein: 3,
    fat: 3.2,
    carbs: 4.7,
  });
  assert.equal(calls.includes("https://supergraph.metro-cc.ru/graphql"), true);
});

await test("ProductService: после сетевой ошибки METRO запрос повторяется один раз", async () => {
  let metroCalls = 0;
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    metroMinIntervalMs: 0,
    fetchImpl: (async (input: string | URL | Request) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url === "https://supergraph.metro-cc.ru/graphql") {
        metroCalls += 1;
        if (metroCalls === 1) throw new TypeError("fetch failed");
        return new Response(JSON.stringify(payload()), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("", { status: 404 });
    }) as typeof fetch,
  });
  const result = await service.lookup(CODE);
  assert.equal(result.source, "metro");
  assert.equal(metroCalls, 2);
});

await test("ProductService: found:false не кэшируется и повторный скан снова пробует источники", async () => {
  let calls = 0;
  const service = new ProductService({
    barcodeListMinIntervalMs: 0,
    metroMinIntervalMs: 0,
    fetchImpl: (async () => {
      calls += 1;
      return new Response("", { status: 404 });
    }) as typeof fetch,
  });
  const first = await service.lookup("4600000000099");
  const afterFirst = calls;
  const second = await service.lookup("4600000000099");
  assert.equal(first.found, false);
  assert.equal(second.found, false);
  assert.equal(calls, afterFirst * 2);
});
