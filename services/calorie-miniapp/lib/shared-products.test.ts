/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/require-await */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ProductService } from "./products.ts";
import { SharedProductCatalog } from "./shared-products.ts";
import type { StoredProduct } from "./types.ts";

await test("общий каталог: ручная карточка сохраняется, переживает перезапуск и обновляется", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gf-shared-catalog-"));
  try {
    const file = path.join(dir, "shared-products.json");
    const now = new Date("2026-12-21T12:00:00.000Z");
    const catalog = new SharedProductCatalog(file, () => now);
    assert.equal(await catalog.get("4606791006526"), null);

    const product: StoredProduct = {
      code: "4606791006526",
      name: "Кола",
      brand: "FUN UP",
      per100: { kcal: 42, protein: 0, fat: 0, carbs: 10.5 },
      createdAt: "2026-12-21T11:00:00.000Z",
      updatedAt: "2026-12-21T11:00:00.000Z",
    };
    await catalog.remember("4606791006526", product);
    const saved = await catalog.get("4606791006526");
    assert.deepEqual(saved, product);

    const reopened = new SharedProductCatalog(file, () => now);
    const fromDisk = await reopened.get("4606791006526");
    assert.equal(fromDisk?.name, "Кола");
    assert.deepEqual(fromDisk?.per100, product.per100);

    await reopened.remember("4606791006526", {
      ...product,
      name: "Кола классическая",
      brand: "FUN UP",
      per100: { kcal: 44, protein: 0, fat: 0, carbs: 11 },
      updatedAt: "2026-12-21T12:30:00.000Z",
    });
    const updated = await reopened.get("4606791006526");
    assert.equal(updated?.name, "Кола классическая");
    assert.equal(updated?.createdAt, "2026-12-21T11:00:00.000Z");
    assert.equal(updated?.updatedAt, "2026-12-21T12:30:00.000Z");

    const raw = await readFile(file, "utf8");
    assert.doesNotMatch(raw, /userId|telegram|1727165608/i);
    const parsed = JSON.parse(raw) as {
      products: Record<string, StoredProduct>;
    };
    assert.equal(parsed.products["4606791006526"]?.name, "Кола классическая");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

await test("общий каталог: ProductService отдаёт ручную карточку без обращения к barcode-list.ru", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "gf-shared-lookup-"));
  try {
    const catalog = new SharedProductCatalog(
      path.join(dir, "shared-products.json"),
    );
    const product: StoredProduct = {
      code: "4606791006526",
      name: "Кола классическая",
      brand: "FUN UP",
      per100: { kcal: 42, protein: 0, fat: 0, carbs: 10.5 },
      createdAt: "2026-12-21T11:00:00.000Z",
      updatedAt: "2026-12-21T11:00:00.000Z",
    };
    await catalog.remember(product.code, product);
    const calls: string[] = [];
    const service = new ProductService({
      barcodeListMinIntervalMs: 0,
      sharedCatalog: catalog,
      fetchImpl: (async (input: string | URL | Request) => {
        calls.push(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        );
        return new Response("{}", { status: 404 });
      }) as typeof fetch,
    });
    const result = await service.lookup(product.code);
    assert.equal(result.found, true);
    assert.equal(result.name, "Кола классическая");
    assert.deepEqual(result.per100, product.per100);
    assert.equal(result.source, "shared");
    assert.equal(
      calls.some((url) => url.includes("barcode-list.ru")),
      false,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
