import type { ProductLookup } from "./types.ts";

type KnownProduct = Omit<ProductLookup, "found" | "code">;

/**
 * Проверенные карточки российских товаров, которых нет в Open Food Facts
 * и barcode-list.ru. Данные фиксируются вручную по открытым источникам —
 * сайты не парсятся на лету.
 *
 * 4606791006519 — FUN UP, «Кола без сахара», 1,5 л:
 * Национальный каталог (национальный-каталог.рф) — название, бренд, 0,4 ккал
 * и 0 г углеводов на 100 мл; health-diet.ru/table_calorie_users/3736347/ —
 * белки 0 г, жиры 0 г. В приложении порция считается в граммах, для напитка
 * 100 мл ≈ 100 г.
 */
const KNOWN_PRODUCTS: Readonly<Record<string, KnownProduct>> = {
  "4606791006519": {
    name: "Кола без сахара",
    brand: "FUN UP",
    per100: { kcal: 0.4, protein: 0, fat: 0, carbs: 0 },
    hasNutrition: true,
    partialNutrition: true,
    needsNutrition: false,
    servingGrams: null,
    imageUrl: null,
    source: "national-catalog",
  },
};

/** Возвращает копию проверенной карточки или null, если штрихкода в ней нет. */
export function knownProductByBarcode(code: string): ProductLookup | null {
  const product = KNOWN_PRODUCTS[code];
  if (!product) return null;
  return { ...structuredClone(product), found: true, code };
}
