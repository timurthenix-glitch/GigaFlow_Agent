import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addDays,
  calculateTargets,
  sanitizeDate,
  scalePer100,
  todayInTimeZone,
  validateGrams,
  validateMealType,
  validatePer100,
  validateProfileInput,
} from "./nutrition.ts";
import type { ProfileInput } from "./types.ts";

const baseProfile: ProfileInput = {
  sex: "male",
  age: 30,
  heightCm: 175,
  weightKg: 70,
  goal: "lose",
  activity: "moderate",
};

await test("validateProfileInput принимает корректную анкету и нормализует числа", () => {
  const parsed = validateProfileInput({ ...baseProfile, weightKg: "70,4", targetWeightKg: 65 });
  assert.equal(parsed.weightKg, 70.4);
  assert.equal(parsed.targetWeightKg, 65);
  assert.equal(parsed.sex, "male");
});

await test("validateProfileInput отклоняет некорректные поля", () => {
  assert.throws(() => validateProfileInput(null), /Заполните параметры/);
  assert.throws(() => validateProfileInput({ ...baseProfile, sex: "other" }), /Укажите пол/);
  assert.throws(() => validateProfileInput({ ...baseProfile, age: 13 }), /возраст от 14 до 100/);
  assert.throws(() => validateProfileInput({ ...baseProfile, age: 30.5 }), /возраст/);
  assert.throws(() => validateProfileInput({ ...baseProfile, heightCm: 231 }), /рост от 120 до 230/);
  assert.throws(() => validateProfileInput({ ...baseProfile, weightKg: 29 }), /вес от 30 до 300/);
  assert.throws(() => validateProfileInput({ ...baseProfile, goal: "bulk" }), /Выберите цель/);
  assert.throws(() => validateProfileInput({ ...baseProfile, activity: "none" }), /активност/);
  assert.throws(() => validateProfileInput({ ...baseProfile, targetWeightKg: 10 }), /целевой вес/);
});

await test("норма для мужчины: дефицит 15%, белки 1.8 г/кг", () => {
  const targets = calculateTargets(baseProfile);
  assert.equal(targets.bmr, 1649);
  assert.equal(targets.tdee, 2560);
  assert.equal(targets.activityFactor, 1.55);
  assert.equal(targets.adjustmentPct, -15);
  assert.equal(targets.kcal, 2170);
  assert.equal(targets.proteinG, 126);
  assert.equal(targets.fatG, 65);
  assert.equal(targets.carbsG, 270);
});

await test("норма для женщины: похудение и расчёт БЖУ", () => {
  const targets = calculateTargets({
    sex: "female",
    age: 28,
    heightCm: 165,
    weightKg: 60,
    goal: "lose",
    activity: "low",
  });
  assert.equal(targets.bmr, 1330);
  assert.equal(targets.tdee, 1600);
  assert.equal(targets.kcal, 1360);
  assert.equal(targets.proteinG, 108);
  assert.equal(targets.fatG, 41);
  assert.equal(targets.carbsG, 140);
});

await test("поддержание и набор веса", () => {
  const maintain = calculateTargets({ ...baseProfile, goal: "maintain" });
  assert.equal(maintain.kcal, 2560);
  assert.equal(maintain.adjustmentPct, 0);
  assert.equal(maintain.proteinG, 105);
  assert.equal(maintain.fatG, 77);
  assert.equal(maintain.carbsG, 362);

  const gain = calculateTargets({
    sex: "male",
    age: 25,
    heightCm: 180,
    weightKg: 80,
    goal: "gain",
    activity: "high",
  });
  assert.equal(gain.bmr, 1805);
  assert.equal(gain.tdee, 3110);
  assert.equal(gain.kcal, 3420);
  assert.equal(gain.adjustmentPct, 10);
});

await test("дефицит не опускает норму ниже безопасного минимума", () => {
  const targets = calculateTargets({
    sex: "female",
    age: 30,
    heightCm: 155,
    weightKg: 45,
    goal: "lose",
    activity: "low",
  });
  assert.equal(targets.tdee, 1330);
  assert.equal(targets.kcal, 1200);
});

await test("если TDEE ниже минимума, норма не превышает расход", () => {
  const targets = calculateTargets({
    sex: "female",
    age: 60,
    heightCm: 145,
    weightKg: 40,
    goal: "lose",
    activity: "low",
  });
  assert.equal(targets.tdee, 1010);
  assert.equal(targets.kcal, 1010);
});

await test("калорийность макросов не превышает цель заметно", () => {
  for (const sex of ["male", "female"] as const) {
    for (const goal of ["lose", "maintain", "gain"] as const) {
      for (const activity of ["low", "light", "moderate", "high"] as const) {
        const targets = calculateTargets({ sex, age: 35, heightCm: 170, weightKg: 65, goal, activity });
        const macroKcal = targets.proteinG * 4 + targets.fatG * 9 + targets.carbsG * 4;
        assert.ok(macroKcal <= targets.kcal + 10, `${sex}/${goal}/${activity}: ${macroKcal} > ${targets.kcal}`);
        assert.ok(macroKcal >= targets.kcal - 20, `${sex}/${goal}/${activity}: ${macroKcal} << ${targets.kcal}`);
        assert.ok(targets.kcal >= 1000);
      }
    }
  }
});

await test("scalePer100 пересчитывает порцию и округляет", () => {
  assert.deepEqual(scalePer100({ kcal: 325, protein: 25, fat: 25, carbs: 0 }, 180), {
    kcal: 585,
    protein: 45,
    fat: 45,
    carbs: 0,
  });
  assert.deepEqual(scalePer100({ kcal: 155, protein: 13, fat: 11, carbs: 1.1 }, 55), {
    kcal: 85,
    protein: 7.2,
    fat: 6.1,
    carbs: 0.6,
  });
});

await test("validatePer100: калорийность обязательна, БЖУ можно не заполнять", () => {
  assert.deepEqual(validatePer100({ kcal: 60 }), { kcal: 60, protein: 0, fat: 0, carbs: 0 });
  assert.deepEqual(validatePer100({ kcal: "60,5", protein: "3", fat: "", carbs: null }), {
    kcal: 60.5,
    protein: 3,
    fat: 0,
    carbs: 0,
  });
  assert.throws(() => validatePer100({ kcal: 1001 }), /калорийность от 0 до 1000/);
  assert.throws(() => validatePer100({ kcal: -1 }), /калорийность/);
  assert.throws(() => validatePer100({ kcal: "abc" }), /калорийность/);
  assert.throws(() => validatePer100({ kcal: 100, protein: 101 }), /Белки/);
  assert.throws(() => validatePer100(null), /калорийность/);
});

await test("validateGrams и validateMealType", () => {
  assert.equal(validateGrams("250,5"), 250.5);
  assert.equal(validateGrams(1), 1);
  assert.equal(validateGrams(5000), 5000);
  assert.throws(() => validateGrams(0), /от 1 до 5000/);
  assert.throws(() => validateGrams(5001), /от 1 до 5000/);
  assert.equal(validateMealType("lunch"), "lunch");
  assert.throws(() => validateMealType("brunch"), /приём пищи/);
});

await test("даты: валидация, прибавление дней, часовой пояс", () => {
  assert.equal(sanitizeDate("2026-12-21"), "2026-12-21");
  assert.equal(sanitizeDate("2026-02-29", "fallback"), "fallback");
  assert.equal(sanitizeDate("2024-02-29"), "2024-02-29");
  assert.equal(sanitizeDate("nonsense", "2026-12-21"), "2026-12-21");
  assert.throws(() => sanitizeDate("nonsense"), /Некорректная дата/);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(todayInTimeZone("Europe/Moscow", new Date("2026-12-21T22:30:00Z")), "2026-12-22");
  assert.equal(todayInTimeZone("UTC", new Date("2026-12-21T22:30:00Z")), "2026-12-21");
});
