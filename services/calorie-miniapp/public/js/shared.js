export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"];
export const MEAL_LABELS = {
  breakfast: "Завтрак",
  lunch: "Обед",
  dinner: "Ужин",
  snack: "Перекус",
};
export const MEAL_ICONS = {
  breakfast: "sun-horizon",
  lunch: "sun",
  dinner: "moon-stars",
  snack: "cookie",
};

export const ACTIVITY_META = {
  low: { title: "Минимальная", desc: "Сидячая работа, почти без спорта", icon: "armchair" },
  light: { title: "Лёгкая", desc: "1–2 тренировки или прогулки в неделю", icon: "person-simple-walk" },
  moderate: { title: "Средняя", desc: "3–5 тренировок в неделю", icon: "person-simple-run" },
  high: { title: "Высокая", desc: "Тренировки почти каждый день", icon: "lightning" },
};
export const ACTIVITY_FACTORS = { low: 1.2, light: 1.375, moderate: 1.55, high: 1.725 };
export const GOAL_META = {
  lose: { title: "Похудеть", desc: "Лёгкий дефицит 15%", icon: "trend-down" },
  maintain: { title: "Держать форму", desc: "Питание в балансе", icon: "equals" },
  gain: { title: "Набрать массу", desc: "Профицит 10%", icon: "trend-up" },
};
export const SEX_META = {
  male: { title: "Мужчина", icon: "gender-male" },
  female: { title: "Женщина", icon: "gender-female" },
};

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function pad2(value) {
  return String(value).padStart(2, "0");
}

export function toISODate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function fromISODate(iso) {
  const [year, month, day] = String(iso).split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1, 12, 0, 0, 0);
}

export function todayISO() {
  return toISODate(new Date());
}

export function addDaysISO(iso, delta) {
  const date = fromISODate(iso);
  date.setDate(date.getDate() + delta);
  return toISODate(date);
}

export function capitalize(text) {
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

const WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];

export function weekdayShort(iso) {
  return WEEKDAYS_SHORT[fromISODate(iso).getDay()];
}

export function weekdayLong(iso) {
  return new Intl.DateTimeFormat("ru-RU", { weekday: "long" }).format(fromISODate(iso));
}

export function dayMonth(iso) {
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }).format(fromISODate(iso));
}

export function formatDateLong(iso) {
  return new Intl.DateTimeFormat("ru-RU", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(fromISODate(iso));
}

export function relativeDayLabel(iso, today = todayISO()) {
  if (iso === today) return "Сегодня";
  if (iso === addDaysISO(today, -1)) return "Вчера";
  if (iso === addDaysISO(today, 1)) return "Завтра";
  return capitalize(formatDateLong(iso));
}

export function formatNumber(value, digits = 0) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  return new Intl.NumberFormat("ru-RU", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  }).format(number);
}

export function formatMacro(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0";
  const rounded = Math.round(number * 10) / 10;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(1).replace(".", ",");
}

export function plural(count, one, few, many) {
  const abs = Math.abs(Math.trunc(Number(count) || 0));
  const mod100 = abs % 100;
  const mod10 = abs % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function defaultMealType(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 16) return "lunch";
  if (hour >= 16 && hour < 22) return "dinner";
  return "snack";
}

export function greetingFor(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Доброе утро";
  if (hour >= 12 && hour < 18) return "Добрый день";
  if (hour >= 18 && hour < 23) return "Добрый вечер";
  return "Доброй ночи";
}

function round1(value) {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

function roundTo10(value) {
  return Math.round(value / 10) * 10;
}

/** Клиентская копия расчёта с сервера — для живого превью на последнем шаге онбординга. */
export function calculateTargets(profile) {
  const factor = ACTIVITY_FACTORS[profile.activity] ?? 1.2;
  const bmrRaw =
    10 * profile.weightKg + 6.25 * profile.heightCm - 5 * profile.age + (profile.sex === "male" ? 5 : -161);
  const tdeeRaw = bmrRaw * factor;
  const tdeeRounded = roundTo10(tdeeRaw);
  const adjustmentPct = profile.goal === "lose" ? -15 : profile.goal === "gain" ? 10 : 0;
  let kcal;
  if (profile.goal === "lose") {
    const floor = profile.sex === "male" ? 1500 : 1200;
    kcal = Math.min(tdeeRounded, Math.max(floor, roundTo10(tdeeRaw * 0.85)));
  } else if (profile.goal === "gain") {
    kcal = roundTo10(tdeeRaw * 1.1);
  } else {
    kcal = tdeeRounded;
  }
  const proteinG = Math.round(profile.weightKg * (profile.goal === "lose" ? 1.8 : profile.goal === "gain" ? 1.7 : 1.5));
  const fatG = Math.round((kcal * 0.27) / 9);
  const carbsG = Math.max(0, Math.round((kcal - proteinG * 4 - fatG * 9) / 4));
  return {
    kcal,
    proteinG,
    fatG,
    carbsG,
    bmr: Math.round(bmrRaw),
    tdee: tdeeRounded,
    activityFactor: factor,
    adjustmentPct,
  };
}

/** Пищевая ценность порции из КБЖУ на 100 г. */
export function scalePer100(per100, grams) {
  const factor = Math.max(0, Number(grams) || 0) / 100;
  return {
    kcal: Math.round((per100?.kcal ?? 0) * factor),
    protein: round1((per100?.protein ?? 0) * factor),
    fat: round1((per100?.fat ?? 0) * factor),
    carbs: round1((per100?.carbs ?? 0) * factor),
  };
}

export function parseDecimal(value) {
  const normalized = String(value ?? "").trim().replace(",", ".").replace(/\s+/g, "");
  if (normalized === "") return NaN;
  return Number(normalized);
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function confidenceLabel(value) {
  if (value === "high") return "Уверенно";
  if (value === "low") return "На глаз";
  return "Примерно";
}

export function initialOf(name) {
  const trimmed = String(name ?? "").trim();
  return trimmed ? trimmed[0].toUpperCase() : "G";
}
