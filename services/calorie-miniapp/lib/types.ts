export type Sex = "male" | "female";
export type Goal = "lose" | "maintain" | "gain";
export type ActivityLevel = "low" | "light" | "moderate" | "high";

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const ENTRY_SOURCES = ["photo", "barcode", "manual"] as const;
export type EntrySource = (typeof ENTRY_SOURCES)[number];

export interface ProfileInput {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  goal: Goal;
  activity: ActivityLevel;
  targetWeightKg?: number;
}

export interface Profile extends ProfileInput {
  createdAt: string;
  updatedAt: string;
}

export interface NutritionTargets {
  kcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  bmr: number;
  tdee: number;
  activityFactor: number;
  adjustmentPct: number;
}

export interface Per100 {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface Totals {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface EntryComponent {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface DiaryEntry {
  id: string;
  type: MealType;
  name: string;
  brand?: string;
  barcode?: string;
  emoji: string;
  source: EntrySource;
  grams: number;
  per100: Per100;
  totals: Totals;
  components?: EntryComponent[];
  createdAt: string;
  updatedAt?: string;
}

export interface StoredProduct {
  code: string;
  name: string;
  brand?: string;
  imageUrl?: string;
  per100: Per100;
  defaultGrams?: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserRecord {
  version: 1;
  profile: Profile | null;
  /** Ключ — дата в формате YYYY-MM-DD в часовом поясе пользователя. */
  days: Record<string, DiaryEntry[]>;
  customProducts: Record<string, StoredProduct>;
  createdAt: string;
  updatedAt: string;
}

export interface DayView {
  date: string;
  entries: DiaryEntry[];
  totals: Totals;
}

export interface AuthUser {
  id: number;
  firstName: string;
  lastName?: string;
  username?: string;
  languageCode?: string;
  photoUrl?: string;
}

export interface ProductLookup {
  found: boolean;
  code: string;
  name?: string;
  brand?: string | null;
  imageUrl?: string | null;
  per100?: Per100 | null;
  hasNutrition?: boolean;
  partialNutrition?: boolean;
  needsNutrition?: boolean;
  servingGrams?: number | null;
  source?:
    | "openfoodfacts"
    | "national-catalog"
    | "metro"
    | "barcode-list"
    | "custom"
    | "shared";
}

export interface CommonFood {
  id: string;
  name: string;
  emoji: string;
  defaultGrams: number;
  per100: Per100;
}

export interface DayStats {
  date: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  count: number;
}
