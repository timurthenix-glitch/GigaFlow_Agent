import type { CommonFood } from "./types.ts";

/**
 * Небольшой справочник базовых продуктов для быстрого ручного добавления.
 * Значения усреднённые, их можно поправить в форме.
 */
export const COMMON_FOODS: readonly CommonFood[] = [
  { id: "egg", name: "Яйцо куриное", emoji: "🥚", defaultGrams: 55, per100: { kcal: 155, protein: 13, fat: 11, carbs: 1.1 } },
  { id: "chicken-breast", name: "Куриная грудка", emoji: "🍗", defaultGrams: 150, per100: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 } },
  { id: "buckwheat", name: "Гречка отварная", emoji: "🥣", defaultGrams: 200, per100: { kcal: 110, protein: 4, fat: 1, carbs: 21 } },
  { id: "rice", name: "Рис отварной", emoji: "🍚", defaultGrams: 200, per100: { kcal: 130, protein: 2.7, fat: 0.3, carbs: 28 } },
  { id: "oatmeal", name: "Овсянка на воде", emoji: "🥣", defaultGrams: 250, per100: { kcal: 88, protein: 3, fat: 1.7, carbs: 15 } },
  { id: "cottage", name: "Творог 5%", emoji: "🥛", defaultGrams: 150, per100: { kcal: 121, protein: 17, fat: 5, carbs: 3 } },
  { id: "banana", name: "Банан", emoji: "🍌", defaultGrams: 120, per100: { kcal: 96, protein: 1.5, fat: 0.2, carbs: 21 } },
  { id: "apple", name: "Яблоко", emoji: "🍎", defaultGrams: 180, per100: { kcal: 52, protein: 0.4, fat: 0.2, carbs: 14 } },
  { id: "bread", name: "Хлеб бородинский", emoji: "🍞", defaultGrams: 40, per100: { kcal: 207, protein: 6.8, fat: 1.3, carbs: 39 } },
  { id: "cheese", name: "Сыр 45%", emoji: "🧀", defaultGrams: 30, per100: { kcal: 350, protein: 25, fat: 27, carbs: 0 } },
  { id: "milk", name: "Молоко 3,2%", emoji: "🥛", defaultGrams: 250, per100: { kcal: 60, protein: 3, fat: 3.2, carbs: 4.7 } },
  { id: "yogurt", name: "Йогурт натуральный 3,2%", emoji: "🍦", defaultGrams: 150, per100: { kcal: 66, protein: 4.3, fat: 3.2, carbs: 4.5 } },
  { id: "cucumber", name: "Огурец", emoji: "🥒", defaultGrams: 100, per100: { kcal: 15, protein: 0.7, fat: 0.1, carbs: 3.6 } },
  { id: "tomato", name: "Помидор", emoji: "🍅", defaultGrams: 120, per100: { kcal: 20, protein: 1.1, fat: 0.2, carbs: 3.7 } },
  { id: "avocado", name: "Авокадо", emoji: "🥑", defaultGrams: 100, per100: { kcal: 160, protein: 2, fat: 14.7, carbs: 8.5 } },
  { id: "salmon", name: "Лосось запечённый", emoji: "🐟", defaultGrams: 120, per100: { kcal: 200, protein: 22, fat: 12, carbs: 0 } },
  { id: "potato", name: "Картофель отварной", emoji: "🥔", defaultGrams: 200, per100: { kcal: 82, protein: 2, fat: 0.4, carbs: 17 } },
  { id: "pasta", name: "Макароны отварные", emoji: "🍝", defaultGrams: 200, per100: { kcal: 158, protein: 5.8, fat: 0.9, carbs: 31 } },
  { id: "sour-cream", name: "Сметана 15%", emoji: "🥣", defaultGrams: 30, per100: { kcal: 160, protein: 2.6, fat: 15, carbs: 3.6 } },
  { id: "oil", name: "Масло подсолнечное", emoji: "🫒", defaultGrams: 10, per100: { kcal: 899, protein: 0, fat: 99.9, carbs: 0 } },
  { id: "chocolate", name: "Шоколад молочный", emoji: "🍫", defaultGrams: 20, per100: { kcal: 535, protein: 7.6, fat: 30, carbs: 59 } },
];
