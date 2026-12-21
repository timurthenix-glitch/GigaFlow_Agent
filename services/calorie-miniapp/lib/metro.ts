import { round1 } from "./nutrition.ts";
import { cleanInline } from "./text.ts";
import type { Per100 } from "./types.ts";

/** Публичный GraphQL каталога METRO; поиск по штрихкоду через fieldFilters. */
export const METRO_GRAPHQL_URL = "https://supergraph.metro-cc.ru/graphql";

export const METRO_BARCODE_QUERY = `query GigaFlowBarcodeLookup($code: String!) {
  search(text: "") {
    products(
      storeId: 10
      from: 0
      size: 3
      showAllActiveProducts: true
      fieldFilters: [{ field: "barcodes", value: $code }]
    ) {
      total
      products {
        name
        barcodes
        manufacturer { name }
        attributes { name text }
      }
    }
  }
}`;

export interface MetroProduct {
  name: string;
  brand: string | null;
  per100: Per100 | null;
  hasNutrition: boolean;
  partialNutrition: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanValue(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return cleanInline(value).slice(0, max);
}

function numberFrom(value: string): number | null {
  const match = /-?\d+(?:[.,]\d+)?/.exec(value);
  if (!match) return null;
  const parsed = Number(match[0].replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Разбирает ответ GraphQL METRO. Принимает только товар, у которого в barcodes
 * есть ровно искомый код; атрибуты КБЖУ считаются на 100 г.
 */
export function parseMetroBarcodeResponse(
  payload: unknown,
  code: string,
): MetroProduct | null {
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  const search = asRecord(data?.search);
  const products = asRecord(search?.products);
  const items = products?.products;
  if (!Array.isArray(items)) return null;
  for (const raw of items) {
    const item = asRecord(raw);
    if (!item) continue;
    const barcodes = Array.isArray(item.barcodes)
      ? item.barcodes.filter(
          (value): value is string => typeof value === "string",
        )
      : [];
    if (!barcodes.includes(code)) continue;
    const name = cleanValue(item.name, 180);
    if (!name) continue;
    const manufacturer = asRecord(item.manufacturer);
    const rawBrand = cleanValue(manufacturer?.name, 100).replace(
      /^[\s"'«»]+|[\s"'«»]+$/g,
      "",
    );
    const brand =
      rawBrand &&
      !/^(?:отсутствует|нет|не указан[ао]?|unknown)$/i.test(rawBrand)
        ? rawBrand
        : null;
    const attrs = Array.isArray(item.attributes) ? item.attributes : [];
    const found: Partial<
      Record<
        "kcal" | "kj" | "protein" | "fat" | "carbs",
        { value: number; score: number }
      >
    > = {};
    for (const rawAttr of attrs) {
      const attr = asRecord(rawAttr);
      if (!attr) continue;
      const label = cleanValue(attr.name, 160).toLowerCase();
      const text = cleanValue(attr.text, 80);
      if (!label || !text || /порц/i.test(label)) continue;
      let kind: "kcal" | "kj" | "protein" | "fat" | "carbs" | null = null;
      if (/^(?:энергетическая ценность|калорийность)/i.test(label)) {
        if (/кдж|kj/i.test(label)) kind = "kj";
        else if (/ккал|kcal/i.test(label)) kind = "kcal";
      } else if (/^белки(?![а-яёa-z])/i.test(label)) kind = "protein";
      else if (/^жиры(?![а-яёa-z])/i.test(label)) kind = "fat";
      else if (/^углеводы(?![а-яёa-z])/i.test(label)) kind = "carbs";
      if (!kind) continue;
      const value = numberFrom(text);
      if (value === null || value < 0) continue;
      const max = kind === "kcal" ? 1000 : kind === "kj" ? 4200 : 100;
      if (value > max) continue;
      const score = /100/.test(label) ? 2 : 1;
      const previous = found[kind];
      if (!previous || score > previous.score) found[kind] = { value, score };
    }

    let kcal = found.kcal?.value;
    const kj = found.kj?.value;
    const protein = found.protein?.value;
    const fat = found.fat?.value;
    const carbs = found.carbs?.value;
    let kcalEstimated = false;
    if (kcal === undefined && kj !== undefined) kcal = round1(kj / 4.184);
    if (
      kcal === undefined &&
      protein !== undefined &&
      fat !== undefined &&
      carbs !== undefined
    ) {
      kcal = round1(protein * 4 + fat * 9 + carbs * 4);
      kcalEstimated = true;
    }
    if (kcal === undefined) {
      return {
        name,
        brand,
        per100: null,
        hasNutrition: false,
        partialNutrition: false,
      };
    }
    return {
      name,
      brand,
      per100: {
        kcal: round1(kcal),
        protein: round1(protein ?? 0),
        fat: round1(fat ?? 0),
        carbs: round1(carbs ?? 0),
      },
      hasNutrition: true,
      partialNutrition:
        kcalEstimated ||
        protein === undefined ||
        fat === undefined ||
        carbs === undefined,
    };
  }
  return null;
}
