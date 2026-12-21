import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { StoredProduct } from "./types.ts";

interface SharedCatalogFile {
  version: 1;
  updatedAt: string;
  products: Record<string, StoredProduct>;
}

/**
 * Общий кэш ручных карточек товаров по штрихкоду. Один раз введённые данные
 * автоматически становятся доступны всем пользователям (без имён и Telegram ID).
 */
export class SharedProductCatalog {
  readonly filePath: string;
  private cache: SharedCatalogFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly now: () => Date;

  constructor(filePath: string, now: () => Date = () => new Date()) {
    this.filePath = filePath;
    this.now = now;
  }

  private empty(): SharedCatalogFile {
    return { version: 1, updatedAt: this.now().toISOString(), products: {} };
  }

  private normalize(
    raw: unknown,
    fallback: SharedCatalogFile,
  ): SharedCatalogFile {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      return fallback;
    const data = raw as Record<string, unknown>;
    const products =
      typeof data.products === "object" &&
      data.products !== null &&
      !Array.isArray(data.products)
        ? (data.products as Record<string, StoredProduct>)
        : {};
    return {
      version: 1,
      updatedAt:
        typeof data.updatedAt === "string"
          ? data.updatedAt
          : fallback.updatedAt,
      products,
    };
  }

  private async load(): Promise<SharedCatalogFile> {
    if (this.cache) return this.cache;
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(this.filePath, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn(
          `[calorie-miniapp] общий каталог не прочитан: ${(error as Error).name}`,
        );
      }
      const fresh = this.empty();
      this.cache = fresh;
      return fresh;
    }
    const record = this.normalize(parsed, this.empty());
    this.cache = record;
    return record;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async save(data: SharedCatalogFile): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temp = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      await rename(temp, this.filePath);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  get(code: string): Promise<StoredProduct | null> {
    return this.enqueue(async () => {
      const data = await this.load();
      const product = data.products[code];
      return product ? structuredClone(product) : null;
    });
  }

  remember(code: string, product: StoredProduct): Promise<void> {
    return this.enqueue(async () => {
      const data = await this.load();
      const previous = data.products[code];
      const timestamp = this.now().toISOString();
      const next: StoredProduct = {
        code,
        name: product.name,
        per100: structuredClone(product.per100),
        createdAt: previous?.createdAt ?? product.createdAt ?? timestamp,
        updatedAt: product.updatedAt || timestamp,
      };
      if (product.brand) next.brand = product.brand;
      if (product.imageUrl) next.imageUrl = product.imageUrl;
      if (product.defaultGrams !== undefined)
        next.defaultGrams = product.defaultGrams;
      const draft = structuredClone(data);
      draft.products[code] = next;
      draft.updatedAt = timestamp;
      await this.save(draft);
      this.cache = draft;
    });
  }
}
