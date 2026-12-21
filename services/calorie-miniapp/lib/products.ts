import { badRequest } from "./errors.ts";
import { knownProductByBarcode } from "./known-products.ts";
import {
  METRO_BARCODE_QUERY,
  METRO_GRAPHQL_URL,
  parseMetroBarcodeResponse,
} from "./metro.ts";
import {
  NATIONAL_CATALOG_BASE,
  parseNationalCatalogProduct,
  parseNationalCatalogSearch,
} from "./national-catalog.ts";
import { round1 } from "./nutrition.ts";
import { cleanInline } from "./text.ts";
import type { Per100, ProductLookup, StoredProduct } from "./types.ts";
import type { SharedProductCatalog } from "./shared-products.ts";

const OFF_FIELDS = [
  "code",
  "product_name",
  "product_name_ru",
  "product_name_en",
  "generic_name",
  "generic_name_ru",
  "generic_name_en",
  "brands",
  "brands_tags",
  "nutriments",
  "quantity",
  "serving_quantity",
  "serving_size",
  "image_front_small_url",
  "image_small_url",
].join(",");

const POSITIVE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 1000;

export interface ProductServiceOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (message: string) => void;
  /** Пауза между запросами к barcode-list.ru: robots.txt просит Crawl-delay 10. */
  barcodeListMinIntervalMs?: number;
  offTimeoutMs?: number;
  /** Пауза между поисками в Национальном каталоге, чтобы не создавать нагрузку. */
  nationalCatalogMinIntervalMs?: number;
  nationalCatalogTimeoutMs?: number;
  /** Пауза между запросами к публичному GraphQL METRO. */
  metroMinIntervalMs?: number;
  metroTimeoutMs?: number;
  /** Общий кэш ручных карточек по штрихкодам (без персональных данных). */
  sharedCatalog?: SharedProductCatalog;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") {
      const cleaned = cleanInline(value);
      if (cleaned) return cleaned;
    }
  }
  return "";
}

function cleanImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1000) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (url.hostname !== "openfoodfacts.org" && !url.hostname.endsWith(".openfoodfacts.org")) return null;
    return url.href;
  } catch {
    return null;
  }
}

function parseBrands(product: Record<string, unknown>): string | null {
  const brands = firstString(product.brands);
  if (brands) return brands.slice(0, 100);
  const tags = product.brands_tags;
  if (Array.isArray(tags)) {
    const cleaned = tags
      .map((tag) => firstString(tag).replace(/^[a-z]{2}:/i, ""))
      .filter((tag) => tag.length > 0);
    if (cleaned.length > 0) return cleaned.slice(0, 2).join(", ").slice(0, 100);
  }
  return null;
}

function parseServingGrams(product: Record<string, unknown>): number | null {
  const serving = toNumber(product.serving_quantity);
  if (serving !== null && serving >= 5 && serving <= 2000) return Math.round(serving);
  const quantity = firstString(product.quantity);
  const match = /(\d+(?:[.,]\d+)?)\s*(?:гр|г|g|мл|ml)(?![а-яёa-z])/iu.exec(quantity);
  if (match) {
    const value = Number(match[1].replace(",", "."));
    if (Number.isFinite(value) && value >= 5 && value <= 2000) return Math.round(value);
  }
  return null;
}

/** КБЖУ на 100 г из nutriments Open Food Facts. Если калорийности нет, вернёт null. */
export function parsePer100FromNutriments(
  nutriments: unknown,
): { per100: Per100; partial: boolean } | null {
  const n = asRecord(nutriments);
  if (!n) return null;
  const kcalRaw = toNumber(n["energy-kcal_100g"]);
  const kjRaw = toNumber(n["energy-kj_100g"]);
  let kcal: number | null = kcalRaw;
  if (kcal === null && kjRaw !== null) kcal = kjRaw / 4.184;
  if (kcal === null || kcal < 0 || kcal > 1000) return null;

  const macro = (key: string): number | null => {
    const value = toNumber(n[key]);
    return value !== null && value >= 0 && value <= 100 ? value : null;
  };
  const protein = macro("proteins_100g");
  const fat = macro("fat_100g");
  const carbs = macro("carbohydrates_100g");
  return {
    per100: {
      kcal: round1(kcal),
      protein: round1(protein ?? 0),
      fat: round1(fat ?? 0),
      carbs: round1(carbs ?? 0),
    },
    partial: protein === null || fat === null || carbs === null,
  };
}

/** Разбирает ответ OFF /api/v2/product. Возвращает null, если продукт не опознан. */
export function parseOpenFoodFactsProduct(payload: unknown, code: string): ProductLookup | null {
  const root = asRecord(payload);
  if (!root || root.status !== 1) return null;
  const product = asRecord(root.product);
  if (!product) return null;
  const name = firstString(
    product.product_name_ru,
    product.product_name,
    product.generic_name_ru,
    product.generic_name,
    product.product_name_en,
    product.generic_name_en,
  );
  if (!name) return null;
  const brand = parseBrands(product);
  const imageUrl = cleanImageUrl(product.image_front_small_url ?? product.image_small_url);
  const servingGrams = parseServingGrams(product);
  const nutrition = parsePer100FromNutriments(product.nutriments);
  const base: ProductLookup = {
    found: true,
    code,
    name: name.slice(0, 180),
    brand,
    imageUrl,
    servingGrams,
    source: "openfoodfacts",
  };
  if (!nutrition) {
    return { ...base, per100: null, hasNutrition: false, needsNutrition: true };
  }
  return {
    ...base,
    per100: nutrition.per100,
    hasNutrition: true,
    partialNutrition: nutrition.partial,
    needsNutrition: false,
  };
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    laquo: "«",
    raquo: "»",
    mdash: "—",
    ndash: "–",
    hellip: "…",
    copy: "©",
    reg: "®",
    deg: "°",
  };
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity[0] === "#") {
      const hex = entity[1]?.toLowerCase() === "x";
      const point = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (Number.isFinite(point) && point >= 0 && point <= 0x10ffff) {
        try {
          return String.fromCodePoint(point);
        } catch {
          return whole;
        }
      }
      return whole;
    }
    return named[entity.toLowerCase()] ?? whole;
  });
}

/** Название товара из HTML barcode-list.ru; КБЖУ этот источник не содержит. */
export function parseBarcodeListHtml(html: string, code: string): string | null {
  // На barcode-list.ru встречается <h1 ...>...</h2> — закрывающий тег не всегда совпадает.
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h[12]>/i.exec(html)?.[1];
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  for (const candidate of [h1, title]) {
    if (!candidate) continue;
    let name = decodeHtmlEntities(candidate.replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    name = name.replace(new RegExp(`\\s*[-–—]\\s*Штрих-код:\\s*${code}\\s*$`, "i"), "").trim();
    name = name.replace(/^Штрих-код:\s*\d+\s*[-–—]?\s*/i, "").trim();
    if (
      name.length >= 2 &&
      !/^Поиск(?:\s*:|\s|$)/i.test(name) &&
      !/не найден|ничего не найдено|страница не найдена|not found/i.test(name)
    ) {
      return name.slice(0, 180);
    }
  }
  return null;
}

export function normalizeBarcode(input: unknown): string {
  const raw = typeof input === "string" ? input : "";
  const code = raw.replace(/[\s-]/g, "");
  if (!/^\d{8,14}$/.test(code)) {
    throw badRequest("Штрихкод должен содержать от 8 до 14 цифр.", "BAD_BARCODE");
  }
  return code;
}

function lookupScore(product: ProductLookup | null): number {
  if (!product?.found) return 0;
  if (product.hasNutrition && product.per100) return product.partialNutrition ? 3 : 4;
  return 1;
}

/** Выбирает самый полный результат; при равенстве сохраняет приоритет источника. */
function pickBestProduct(products: Array<ProductLookup | null>): ProductLookup | null {
  let best: ProductLookup | null = null;
  let bestScore = 0;
  for (const product of products) {
    const score = lookupScore(product);
    if (score > bestScore) {
      best = product;
      bestScore = score;
    }
  }
  return best;
}

export class ProductService {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly barcodeListMinIntervalMs: number;
  private readonly offTimeoutMs: number;
  private readonly nationalCatalogMinIntervalMs: number;
  private readonly nationalCatalogTimeoutMs: number;
  private readonly metroMinIntervalMs: number;
  private readonly metroTimeoutMs: number;
  private readonly sharedCatalog: SharedProductCatalog | null;
  private readonly cache = new Map<string, { at: number; result: ProductLookup }>();
  private barcodeListLastAt = 0;
  private barcodeListQueue: Promise<unknown> = Promise.resolve();
  private nationalCatalogLastAt = 0;
  private nationalCatalogQueue: Promise<unknown> = Promise.resolve();
  private metroLastAt = 0;
  private metroQueue: Promise<unknown> = Promise.resolve();

  constructor(options: ProductServiceOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.log = options.log ?? (() => undefined);
    this.barcodeListMinIntervalMs = options.barcodeListMinIntervalMs ?? 10_000;
    this.offTimeoutMs = options.offTimeoutMs ?? 9_000;
    this.nationalCatalogMinIntervalMs = options.nationalCatalogMinIntervalMs ?? 1_000;
    this.nationalCatalogTimeoutMs = options.nationalCatalogTimeoutMs ?? 8_000;
    this.metroMinIntervalMs = options.metroMinIntervalMs ?? 1_200;
    this.metroTimeoutMs = options.metroTimeoutMs ?? 6_000;
    this.sharedCatalog = options.sharedCatalog ?? null;
  }

  private async fetchOff(code: string): Promise<ProductLookup | null> {
    const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${encodeURIComponent(OFF_FIELDS)}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": "GigaFlowCalories/1.0 (Telegram Mini App; nutrition lookup)",
        },
        signal: AbortSignal.timeout(this.offTimeoutMs),
      });
    } catch (error) {
      this.log(`[products] Open Food Facts недоступен: ${(error as Error).name}`);
      return null;
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      this.log(`[products] Open Food Facts HTTP ${response.status}`);
      return null;
    }
    try {
      return parseOpenFoodFactsProduct(await response.json(), code);
    } catch {
      this.log("[products] Open Food Facts вернул не-JSON");
      return null;
    }
  }

  private async fetchBarcodeListNow(code: string): Promise<string | null> {
    const search = encodeURIComponent("Поиск.htm");
    const url = `https://barcode-list.ru/barcode/RU/${search}?barcode=${code}`;
    try {
      const response = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "ru-RU,ru;q=0.9",
          "User-Agent":
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 GigaFlowCalories/1.0",
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        this.log(`[products] barcode-list.ru HTTP ${response.status}`);
        return null;
      }
      return parseBarcodeListHtml(await response.text(), code);
    } catch (error) {
      this.log(`[products] barcode-list.ru недоступен: ${(error as Error).name}`);
      return null;
    }
  }

  private fetchBarcodeList(code: string): Promise<string | null> {
    const run = this.barcodeListQueue.then(
      async () => {
        const wait = this.barcodeListMinIntervalMs - (this.now() - this.barcodeListLastAt);
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        this.barcodeListLastAt = this.now();
        return this.fetchBarcodeListNow(code);
      },
      async () => {
        this.barcodeListLastAt = this.now();
        return this.fetchBarcodeListNow(code);
      },
    );
    this.barcodeListQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async fetchNationalCatalogNow(code: string): Promise<ProductLookup | null> {
    const headers = {
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "ru-RU,ru;q=0.9",
      "User-Agent":
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 GigaFlowCalories/1.0",
    };
    const searchUrl = `${NATIONAL_CATALOG_BASE}/search/?q=${encodeURIComponent(code)}&type=goods`;
    let searchHtml: string;
    try {
      const response = await this.fetchImpl(searchUrl, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(this.nationalCatalogTimeoutMs),
      });
      if (!response.ok) {
        this.log(`[products] Национальный каталог HTTP ${response.status}`);
        return null;
      }
      searchHtml = await response.text();
    } catch (error) {
      this.log(`[products] Национальный каталог недоступен: ${(error as Error).name}`);
      return null;
    }
    const hit = parseNationalCatalogSearch(searchHtml, code);
    if (!hit) return null;

    let parsed: ReturnType<typeof parseNationalCatalogProduct> = null;
    try {
      const response = await this.fetchImpl(hit.url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(this.nationalCatalogTimeoutMs),
      });
      if (response.ok) parsed = parseNationalCatalogProduct(await response.text(), code);
      else this.log(`[products] Национальный каталог, карточка HTTP ${response.status}`);
    } catch (error) {
      this.log(`[products] Национальный каталог, карточка недоступна: ${(error as Error).name}`);
    }

    const name = parsed?.name ?? hit.name;
    if (!name) return null;
    const hasNutrition = Boolean(parsed?.hasNutrition && parsed.per100);
    const result: ProductLookup = {
      found: true,
      code,
      name,
      brand: parsed?.brand ?? hit.brand,
      imageUrl: null,
      per100: hasNutrition ? (parsed?.per100 ?? null) : null,
      hasNutrition,
      needsNutrition: !hasNutrition,
      servingGrams: null,
      source: "national-catalog",
    };
    if (hasNutrition) result.partialNutrition = parsed?.partialNutrition ?? false;
    return result;
  }

  private fetchNationalCatalog(code: string): Promise<ProductLookup | null> {
    const run = this.nationalCatalogQueue.then(
      async () => {
        const wait =
          this.nationalCatalogMinIntervalMs - (this.now() - this.nationalCatalogLastAt);
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        this.nationalCatalogLastAt = this.now();
        return this.fetchNationalCatalogNow(code);
      },
      async () => {
        this.nationalCatalogLastAt = this.now();
        return this.fetchNationalCatalogNow(code);
      },
    );
    this.nationalCatalogQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async fetchMetroNow(code: string): Promise<ProductLookup | null> {
    let response: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        response = await this.fetchImpl(METRO_GRAPHQL_URL, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "Accept-Language": "ru-RU,ru;q=0.9",
            "User-Agent":
              "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 GigaFlowCalories/1.0",
            Origin: "https://online.metro-cc.ru",
            Referer: "https://online.metro-cc.ru/",
          },
          body: JSON.stringify({
            query: METRO_BARCODE_QUERY,
            variables: { code },
          }),
          signal: AbortSignal.timeout(this.metroTimeoutMs),
        });
        break;
      } catch (error) {
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        this.log(`[products] METRO недоступен: ${(error as Error).name}`);
        return null;
      }
    }
    if (!response) return null;
    if (!response.ok) {
      this.log(`[products] METRO GraphQL HTTP ${response.status}`);
      return null;
    }
    try {
      const parsed = parseMetroBarcodeResponse(await response.json(), code);
      if (!parsed) return null;
      const result: ProductLookup = {
        found: true,
        code,
        name: parsed.name,
        brand: parsed.brand,
        imageUrl: null,
        per100: parsed.per100,
        hasNutrition: parsed.hasNutrition,
        needsNutrition: !parsed.hasNutrition,
        servingGrams: null,
        source: "metro",
      };
      if (parsed.hasNutrition) result.partialNutrition = parsed.partialNutrition;
      return result;
    } catch {
      this.log("[products] METRO GraphQL вернул не-JSON");
      return null;
    }
  }

  private fetchMetro(code: string): Promise<ProductLookup | null> {
    const run = this.metroQueue.then(
      async () => {
        const wait = this.metroMinIntervalMs - (this.now() - this.metroLastAt);
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        this.metroLastAt = this.now();
        return this.fetchMetroNow(code);
      },
      async () => {
        this.metroLastAt = this.now();
        return this.fetchMetroNow(code);
      },
    );
    this.metroQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private cached(code: string): ProductLookup | null {
    const entry = this.cache.get(code);
    if (!entry) return null;
    const ttl = entry.result.hasNutrition ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS;
    if (this.now() - entry.at > ttl) {
      this.cache.delete(code);
      return null;
    }
    this.cache.delete(code);
    this.cache.set(code, entry);
    return structuredClone(entry.result);
  }

  private remember(code: string, result: ProductLookup): void {
    this.cache.delete(code);
    if (!result.found) return;
    this.cache.set(code, { at: this.now(), result: structuredClone(result) });
    while (this.cache.size > CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private fromCustom(code: string, product: StoredProduct): ProductLookup {
    return {
      found: true,
      code,
      name: product.name,
      brand: product.brand ?? null,
      imageUrl: product.imageUrl ?? null,
      per100: product.per100,
      hasNutrition: true,
      partialNutrition: false,
      needsNutrition: false,
      servingGrams: null,
      source: "custom",
    };
  }

  /** Сбрасывает результат в памяти после ручного сохранения/обновления карточки. */
  invalidate(code: string): void {
    this.cache.delete(code);
  }

  private async fromShared(code: string): Promise<ProductLookup | null> {
    if (!this.sharedCatalog) return null;
    const product = await this.sharedCatalog.get(code).catch((error: unknown) => {
      this.log(`[products] общий каталог недоступен: ${(error as Error).name}`);
      return null;
    });
    if (!product) return null;
    return {
      found: true,
      code,
      name: product.name,
      brand: product.brand ?? null,
      imageUrl: product.imageUrl ?? null,
      per100: product.per100,
      hasNutrition: true,
      partialNutrition: false,
      needsNutrition: false,
      servingGrams: product.defaultGrams ?? null,
      source: "shared",
    };
  }

  /**
   * Ищет продукт по штрихкоду. Сначала — сохранённый пользователем продукт,
   * затем Open Food Facts (там есть КБЖУ), затем проверенная локальная карточка,
   * затем Национальный каталог, общий кэш ручных карточек и barcode-list.ru.
   */
  async lookup(
    codeInput: unknown,
    customProducts: Readonly<Record<string, StoredProduct>> = {},
  ): Promise<ProductLookup> {
    const code = normalizeBarcode(codeInput);
    const custom = customProducts[code];
    if (custom) return this.fromCustom(code, custom);

    const cached = this.cached(code);
    if (cached) return cached;

    const off = await this.fetchOff(code);
    if (off && !off.needsNutrition) {
      this.remember(code, off);
      return structuredClone(off);
    }

    const known = knownProductByBarcode(code);
    if (known?.hasNutrition) {
      const result = {
        ...known,
        imageUrl: known.imageUrl ?? off?.imageUrl ?? null,
      };
      this.remember(code, result);
      return structuredClone(result);
    }

    const national = await this.fetchNationalCatalog(code);
    let metro: ProductLookup | null = null;
    if (!national || !national.hasNutrition || national.partialNutrition) {
      metro = await this.fetchMetro(code);
    }
    const best = pickBestProduct([off, national, metro]);
    let result: ProductLookup;
    if (best?.hasNutrition && best.per100) {
      result = {
        ...best,
        brand: best.brand ?? national?.brand ?? metro?.brand ?? off?.brand ?? null,
        imageUrl: best.imageUrl ?? off?.imageUrl ?? null,
      };
    } else {
      const shared = await this.fromShared(code);
      if (shared) {
        result = {
          ...shared,
          imageUrl: shared.imageUrl ?? off?.imageUrl ?? best?.imageUrl ?? null,
        };
      } else {
        const listName = await this.fetchBarcodeList(code);
        if (best) {
          result = {
            ...best,
            name: listName ?? best.name ?? off?.name ?? "",
            brand: best.brand ?? national?.brand ?? metro?.brand ?? off?.brand ?? null,
            imageUrl: best.imageUrl ?? off?.imageUrl ?? null,
            per100: null,
            hasNutrition: false,
            needsNutrition: true,
          };
        } else if (listName) {
          result = {
            found: true,
            code,
            name: listName,
            brand: null,
            imageUrl: null,
            per100: null,
            hasNutrition: false,
            needsNutrition: true,
            servingGrams: null,
            source: "barcode-list",
          };
        } else {
          result = { found: false, code };
        }
      }
    }
    this.remember(code, result);
    return structuredClone(result);
  }
}
