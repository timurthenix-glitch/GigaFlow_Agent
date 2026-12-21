import { round1 } from "./nutrition.ts";
import type { Per100 } from "./types.ts";

/** Публичный поиск Национального каталога (ГС1 РУС): карточки товаров по штрихкоду. */
export const NATIONAL_CATALOG_HOST =
  "xn----7sbabas4ajkhfocclk9d3cvfsa.xn--p1ai";
export const NATIONAL_CATALOG_BASE = `https://${NATIONAL_CATALOG_HOST}`;

export interface NationalCatalogHit {
  url: string;
  name: string;
  brand: string | null;
}

export interface NationalCatalogProduct {
  name: string;
  brand: string | null;
  per100: Per100 | null;
  hasNutrition: boolean;
  partialNutrition: boolean;
}

type NutrientKind = "kcal" | "kj" | "protein" | "fat" | "carbs";
type NutrientCandidate = { value: number; score: number };

function decodeEntities(input: string): string {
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
  return input.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (whole, entity: string) => {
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
    },
  );
}

function textOnly(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function cleanLimit(input: string, max: number): string {
  return textOnly(input).slice(0, max);
}

function normalizeBrand(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.replace(/^[\s"'«»]+|[\s"'«»]+$/g, "").slice(0, 100);
  if (!cleaned || /^(?:отсутствует|нет|не указан[ао]?|unknown)$/i.test(cleaned))
    return null;
  return cleaned;
}

/**
 * Находит в HTML результатов поиска карточку ровно с этим штрихкодом.
 * Возвращает канонический URL (punycode) и название/бренд из карточки.
 */
export function parseNationalCatalogSearch(
  html: string,
  code: string,
): NationalCatalogHit | null {
  const anchorRe = /<a\b[^>]*?\bhref\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let found: NationalCatalogHit | null = null;
  for (const match of html.matchAll(anchorRe)) {
    const href = decodeEntities(match[1]).trim();
    let url: URL;
    try {
      url = new URL(href, NATIONAL_CATALOG_BASE);
    } catch {
      continue;
    }
    if (url.hostname !== NATIONAL_CATALOG_HOST) continue;
    const codeMatch = /^\/product\/(\d{8,14})-[^/?#]+$/.exec(url.pathname);
    if (!codeMatch || codeMatch[1] !== code) continue;
    const inner = match[2];
    const brandMatch =
      /<span\b[^>]*class="[^"]*\btext-color_fade\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(
        inner,
      );
    const brand = brandMatch
      ? (normalizeBrand(cleanLimit(brandMatch[1], 100)) ?? "")
      : "";
    const name = cleanLimit(inner.replace(brandMatch?.[0] ?? "", " "), 180);
    if (!name) continue;
    url.hash = "";
    url.search = "";
    if (!found) {
      found = { url: url.href, name, brand: brand || null };
    } else if (!found.brand && brand) {
      found.brand = brand;
    }
  }
  return found;
}

function hasBarcode(html: string, code: string): boolean {
  if (html.includes(`gtin="${code}"`) || html.includes(`gtin='${code}'`))
    return true;
  return new RegExp(`>\\s*${code}\\s*<`).test(html);
}

function isPer100Unit(unit: string): boolean {
  return /\/100(?:г|g|мл|ml)/i.test(unit.replace(/\s+/g, ""));
}

/**
 * Разбирает карточку товара Национального каталога. КБЖУ может быть неполным:
 * тогда hasNutrition=false, а название/бренд всё равно пригодны для формы.
 */
export function parseNationalCatalogProduct(
  html: string,
  code: string,
): NationalCatalogProduct | null {
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1];
  const name = h1 ? cleanLimit(h1, 180) : "";
  if (!name || !hasBarcode(html, code)) return null;

  const rows: Array<[string, string]> = [];
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [
      ...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi),
    ].map((cell) => textOnly(cell[1]));
    if (cells.length >= 2 && cells[0] && cells[1])
      rows.push([cells[0], cells[1]]);
  }

  let brand: string | null = null;
  let macroUnit = "";
  let kcalUnit = "";
  let kjUnit = "";
  for (const [label, value] of rows) {
    if (/^Товарный знак/i.test(label)) brand = normalizeBrand(value);
    else if (/^Единица измерения белков, жиров, углеводов/i.test(label))
      macroUnit = value.toLowerCase();
    else if (/^Единица измерения энергетической ценности.*ккал/i.test(label))
      kcalUnit = value.toLowerCase();
    else if (/^Единица измерения энергетической ценности.*кДж/i.test(label))
      kjUnit = value.toLowerCase();
  }

  const nutrients: Partial<Record<NutrientKind, NutrientCandidate>> = {};
  for (const [label, value] of rows) {
    if (/^(?:Единица измерения|Массовая доля|Жирность)/i.test(label)) continue;
    let kind: NutrientKind | null = null;
    if (/^Энергетическая ценность/i.test(label)) {
      if (/ккал/i.test(label)) kind = "kcal";
      else if (/кДж/i.test(label)) kind = "kj";
    } else {
      const macro =
        /^(?:Количество\s+)?(Белк(?:и|ов)|Жир(?:ы|ов)|Углевод(?:ы|ов))(?![А-Яа-яЁёA-Za-z])/i.exec(
          label,
        );
      if (macro) {
        const stem = macro[1].toLowerCase();
        kind = stem.startsWith("белк")
          ? "protein"
          : stem.startsWith("жир")
            ? "fat"
            : "carbs";
      }
    }
    if (!kind) continue;

    const compact = label.toLowerCase().replace(/\s+/g, "");
    const hasPer100Label = /(?:ккал|кдж|г)\/100(?:г|мл)/i.test(compact);
    const hasPortionLabel = /(?:ккал|кдж|г)\/порци/i.test(compact);
    const unit =
      kind === "kcal" ? kcalUnit : kind === "kj" ? kjUnit : macroUnit;
    const per100 = hasPer100Label || (!hasPortionLabel && isPer100Unit(unit));
    if (!per100) continue;

    const numeric = /-?\d+(?:[.,]\d+)?/.exec(value);
    if (!numeric) continue;
    const parsed = Number(numeric[0].replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) continue;
    const max = kind === "kcal" ? 1000 : kind === "kj" ? 4200 : 100;
    if (parsed > max) continue;
    const score = /Точное значение/i.test(label)
      ? 3
      : /(?:^|,)\s*От(?![А-Яа-яЁёA-Za-z])/i.test(label)
        ? 2
        : 1;
    const previous = nutrients[kind];
    if (!previous || score > previous.score)
      nutrients[kind] = { value: parsed, score };
  }

  let kcal = nutrients.kcal?.value;
  const kj = nutrients.kj?.value;
  const protein = nutrients.protein?.value;
  const fat = nutrients.fat?.value;
  const carbs = nutrients.carbs?.value;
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
