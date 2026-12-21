import { badRequest } from "./errors.ts";
import { cleanInline } from "./text.ts";
import {
  MEAL_TYPES,
  type ActivityLevel,
  type EntryComponent,
  type Goal,
  type MealType,
  type NutritionTargets,
  type Per100,
  type ProfileInput,
  type Sex,
  type Totals,
} from "./types.ts";

export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  low: 1.2,
  light: 1.375,
  moderate: 1.55,
  high: 1.725,
};

export const ACTIVITY_LABELS: Record<ActivityLevel, string> = {
  low: "Минимальная активность",
  light: "Лёгкая активность",
  moderate: "Средняя активность",
  high: "Высокая активность",
};

const SEXES: readonly Sex[] = ["male", "female"];
const GOALS: readonly Goal[] = ["lose", "maintain", "gain"];
const ACTIVITIES: readonly ActivityLevel[] = ["low", "light", "moderate", "high"];

export function round1(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export function roundTo10(value: number): number {
  return Math.round(value / 10) * 10;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function requiredNumber(
  source: Record<string, unknown>,
  key: string,
  message: string,
): number {
  const value = toFiniteNumber(source[key]);
  if (value === null) throw badRequest(message);
  return value;
}

function assertRange(value: number, min: number, max: number, message: string): void {
  if (value < min || value > max) throw badRequest(message);
}

/** Проверяет анкету и возвращает нормализованные числа. */
export function validateProfileInput(input: unknown): ProfileInput {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw badRequest("Заполните параметры профиля.");
  }
  const raw = input as Record<string, unknown>;
  if (!SEXES.includes(raw.sex as Sex)) {
    throw badRequest("Укажите пол.");
  }
  if (!GOALS.includes(raw.goal as Goal)) {
    throw badRequest("Выберите цель.");
  }
  if (!ACTIVITIES.includes(raw.activity as ActivityLevel)) {
    throw badRequest("Выберите уровень активности.");
  }

  const age = requiredNumber(raw, "age", "Укажите возраст от 14 до 100 лет.");
  if (!Number.isInteger(age) || age < 14 || age > 100) {
    throw badRequest("Укажите возраст от 14 до 100 лет.");
  }

  const heightCm = requiredNumber(raw, "heightCm", "Укажите рост от 120 до 230 см.");
  assertRange(heightCm, 120, 230, "Укажите рост от 120 до 230 см.");

  const weightKg = requiredNumber(raw, "weightKg", "Укажите вес от 30 до 300 кг.");
  assertRange(weightKg, 30, 300, "Укажите вес от 30 до 300 кг.");

  let targetWeightKg: number | undefined;
  const rawTarget = raw.targetWeightKg;
  if (rawTarget !== undefined && rawTarget !== null && rawTarget !== "") {
    const parsed = toFiniteNumber(rawTarget);
    if (parsed === null) {
      throw badRequest("Укажите целевой вес от 30 до 300 кг или оставьте поле пустым.");
    }
    assertRange(
      parsed,
      30,
      300,
      "Укажите целевой вес от 30 до 300 кг или оставьте поле пустым.",
    );
    targetWeightKg = round1(parsed);
  }

  const result: ProfileInput = {
    sex: raw.sex as Sex,
    age,
    heightCm: round1(heightCm),
    weightKg: round1(weightKg),
    goal: raw.goal as Goal,
    activity: raw.activity as ActivityLevel,
  };
  if (targetWeightKg !== undefined) result.targetWeightKg = targetWeightKg;
  return result;
}

/**
 * Суточная норма по формуле Миффлина — Сан Жеора.
 * Похудение: дефицит 15% и не ниже безопасного минимума (1500/1200 ккал).
 * Поддержание: TDEE. Набор: профицит 10%.
 */
export function calculateTargets(
  profile: Pick<ProfileInput, "sex" | "age" | "heightCm" | "weightKg" | "goal" | "activity">,
): NutritionTargets {
  const { sex, age, heightCm, weightKg, goal, activity } = profile;
  const activityFactor = ACTIVITY_FACTORS[activity];
  const bmrRaw = 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161);
  const tdeeRaw = bmrRaw * activityFactor;
  const adjustmentPct = goal === "lose" ? -15 : goal === "gain" ? 10 : 0;

  let kcal: number;
  const tdeeRounded = roundTo10(tdeeRaw);
  if (goal === "lose") {
    const floor = sex === "male" ? 1500 : 1200;
    const withDeficit = roundTo10(tdeeRaw * 0.85);
    kcal = Math.min(tdeeRounded, Math.max(floor, withDeficit));
  } else if (goal === "gain") {
    kcal = roundTo10(tdeeRaw * 1.1);
  } else {
    kcal = tdeeRounded;
  }

  const proteinPerKg = goal === "lose" ? 1.8 : goal === "gain" ? 1.7 : 1.5;
  const proteinG = Math.round(weightKg * proteinPerKg);
  const fatG = Math.round((kcal * 0.27) / 9);
  const carbsG = Math.max(0, Math.round((kcal - proteinG * 4 - fatG * 9) / 4));

  return {
    kcal,
    proteinG,
    fatG,
    carbsG,
    bmr: Math.round(bmrRaw),
    tdee: tdeeRounded,
    activityFactor,
    adjustmentPct,
  };
}

/** КБЖУ на 100 г: калорийность обязательна, БЖУ можно не указывать (0). */
export function validatePer100(input: unknown): Per100 {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw badRequest("Укажите калорийность и БЖУ на 100 г.");
  }
  const raw = input as Record<string, unknown>;
  const kcal = toFiniteNumber(raw.kcal);
  if (kcal === null || kcal < 0 || kcal > 1000) {
    throw badRequest("Укажите калорийность от 0 до 1000 ккал на 100 г.");
  }
  const macro = (key: "protein" | "fat" | "carbs", label: string): number => {
    const value = raw[key];
    if (value === undefined || value === null || value === "") return 0;
    const parsed = toFiniteNumber(value);
    if (parsed === null || parsed < 0 || parsed > 100) {
      throw badRequest(`${label} на 100 г должно быть от 0 до 100.`);
    }
    return round1(parsed);
  };
  return {
    kcal: round1(kcal),
    protein: macro("protein", "Белки"),
    fat: macro("fat", "Жиры"),
    carbs: macro("carbs", "Углеводы"),
  };
}

export function validateGrams(input: unknown): number {
  const grams = toFiniteNumber(input);
  if (grams === null || grams < 1 || grams > 5000) {
    throw badRequest("Укажите порцию от 1 до 5000 г.");
  }
  return round1(grams);
}

export function validateMealType(input: unknown): MealType {
  if (typeof input !== "string" || !MEAL_TYPES.includes(input as MealType)) {
    throw badRequest("Выберите приём пищи.");
  }
  return input as MealType;
}

/** Пищевая ценность порции из значения на 100 г. */
export function scalePer100(per100: Per100, grams: number): Totals {
  const factor = grams / 100;
  return {
    kcal: Math.round(per100.kcal * factor),
    protein: round1(per100.protein * factor),
    fat: round1(per100.fat * factor),
    carbs: round1(per100.carbs * factor),
  };
}

export function sumTotals(items: readonly Totals[]): Totals {
  let kcal = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  for (const item of items) {
    kcal += item.kcal;
    protein += item.protein;
    fat += item.fat;
    carbs += item.carbs;
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    fat: round1(fat),
    carbs: round1(carbs),
  };
}

export function sanitizeName(input: unknown, fallback?: string): string {
  const raw = typeof input === "string" ? input : "";
  const cleaned = cleanInline(raw).slice(0, 160);
  if (cleaned.length === 0) {
    if (fallback !== undefined) return fallback;
    throw badRequest("Укажите название блюда.");
  }
  return cleaned;
}

export function sanitizeComponents(input: unknown): EntryComponent[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const components: EntryComponent[] = [];
  for (const item of input.slice(0, 16)) {
    if (typeof item !== "object" || item === null) continue;
    const raw = item as Record<string, unknown>;
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 100) : "";
    const grams = toFiniteNumber(raw.grams);
    if (name.length === 0 || grams === null || grams <= 0) continue;
    const num = (key: string): number => {
      const value = toFiniteNumber(raw[key]);
      return value === null || value < 0 ? 0 : round1(value);
    };
    components.push({
      name,
      grams: round1(grams),
      kcal: Math.round(num("kcal")),
      protein: num("protein"),
      fat: num("fat"),
      carbs: num("carbs"),
    });
  }
  return components.length > 0 ? components : undefined;
}

export function sanitizeDate(input: unknown, fallback?: string): string {
  const value = typeof input === "string" ? input.trim() : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day &&
      year >= 2020 &&
      year <= 2100
    ) {
      return value;
    }
  }
  if (fallback !== undefined) return fallback;
  throw badRequest("Некорректная дата.");
}

export function addDays(date: string, delta: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + delta));
  return value.toISOString().slice(0, 10);
}

/** Сегодняшняя дата в заданном часовом поясе (Europe/Moscow по умолчанию). */
export function todayInTimeZone(timeZone = "Europe/Moscow", now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
