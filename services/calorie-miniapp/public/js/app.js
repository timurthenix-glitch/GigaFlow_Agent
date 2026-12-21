import { api, getInitData, getTelegram, loadTelegramSdk } from "./api.js";
import { icon } from "./icons.js";
import { compressImage } from "./image.js";
import {
  friendlyCameraError,
  scanBarcodeFromImage,
  startScanner,
  stopScanner,
} from "./scanner.js";
import {
  ACTIVITY_META,
  GOAL_META,
  MEAL_ICONS,
  MEAL_LABELS,
  MEAL_TYPES,
  SEX_META,
  addDaysISO,
  calculateTargets,
  capitalize,
  clamp,
  confidenceLabel,
  dayMonth,
  defaultMealType,
  escapeHtml,
  formatDateLong,
  formatMacro,
  formatNumber,
  fromISODate,
  greetingFor,
  initialOf,
  parseDecimal,
  plural,
  relativeDayLabel,
  scalePer100,
  toISODate,
  todayISO,
  weekdayShort,
} from "./shared.js";

const appEl = document.getElementById("app");
const dialogEl = document.getElementById("app-dialog");
const navEl = document.getElementById("bottom-nav");
const toastRoot = document.getElementById("toast-root");
const photoInput = document.getElementById("photo-input");
const barcodeFileInput = document.getElementById("barcode-file-input");

const DRAFT_KEY = "gf-calories-onboarding-v1";
const ONBOARDING_STEPS = [
  "welcome",
  "body",
  "metrics",
  "goal",
  "activity",
  "result",
];
const RING_RADIUS = 95;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const reducedMotion = Boolean(
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
);

const state = {
  screen: "boot",
  error: null,
  user: null,
  profile: null,
  targets: null,
  commonFoods: [],
  savedFoods: [],
  view: "home",
  today: todayISO(),
  selectedDate: todayISO(),
  day: null,
  dayLoading: false,
  dayToken: 0,
  stats: null,
  statsLoading: false,
  statsError: "",
  statsToken: 0,
  dialog: null,
  ob: null,
  addMeal: defaultMealType(),
  photo: null,
  barcode: null,
  manual: null,
  entryEdit: null,
  toastSeq: 0,
};

let analysisTimer = null;
let activeAbort = null;
let busyIconRefresh = null;

/* -------------------------------------------------------------------------- */
/*                            Telegram + small helpers                         */
/* -------------------------------------------------------------------------- */

function applyTheme() {
  const tg = getTelegram();
  let scheme = tg?.colorScheme;
  if (scheme !== "dark" && scheme !== "light") {
    scheme =
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  }
  const isDark = scheme === "dark";
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", isDark ? "#0f1612" : "#f2f4f0");
  try {
    tg?.setHeaderColor?.(isDark ? "#0f1612" : "#f2f4f0");
    tg?.setBackgroundColor?.(isDark ? "#0f1612" : "#f2f4f0");
  } catch {
    /* старые версии Telegram не умеют эти методы */
  }
}

const wiredTelegramApps = new WeakSet();

function wireTelegram(tg) {
  if (!tg || typeof tg !== "object" || wiredTelegramApps.has(tg)) return;
  wiredTelegramApps.add(tg);
  try {
    tg.ready?.();
    tg.expand?.();
    tg.disableVerticalSwipes?.();
    tg.onEvent?.("themeChanged", applyTheme);
  } catch {
    /* не критично */
  }
}

function initTelegram() {
  applyTheme();
  wireTelegram(getTelegram());
  loadTelegramSdk();
  // Официальный SDK грузится асинхронно: если он пришёл позже нашего fallback,
  // всё равно вызываем ready()/expand() и подписываемся на смену темы.
  let attempts = 0;
  const timer = window.setInterval(() => {
    attempts += 1;
    const sdk = window.Telegram?.WebApp;
    if (sdk) {
      wireTelegram(sdk);
      applyTheme();
      window.clearInterval(timer);
    } else if (attempts >= 24) {
      window.clearInterval(timer);
    }
  }, 250);
}

function haptic(kind = "impact", style = "light") {
  const feedback = getTelegram()?.HapticFeedback;
  if (!feedback) return;
  try {
    if (kind === "selection") feedback.selectionChanged?.();
    else if (kind === "success" || kind === "warning" || kind === "error") {
      feedback.notificationOccurred?.(kind);
    } else feedback.impactOccurred?.(style);
  } catch {
    /* ignore */
  }
}

function showToast(message, kind = "success") {
  const el = document.createElement("div");
  el.className = `toast${kind === "error" ? " error" : ""}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.innerHTML = `${icon(kind === "error" ? "warning-circle" : "check-circle")}<span>${escapeHtml(message)}</span>`;
  toastRoot.appendChild(el);
  while (toastRoot.children.length > 2) toastRoot.firstElementChild?.remove();
  window.setTimeout(() => {
    el.classList.add("out");
    window.setTimeout(() => el.remove(), 260);
  }, 3200);
}

function setButtonBusy(button, busy, busyLabel, idleLabel) {
  if (!button) return;
  button.disabled = Boolean(busy);
  if (busy) {
    button.dataset.idleHtml = button.innerHTML;
    button.innerHTML = `<span class="spinner dark" aria-hidden="true"></span><span>${escapeHtml(busyLabel)}</span>`;
  } else if (button.dataset.idleHtml) {
    button.innerHTML = idleLabel
      ? escapeHtml(idleLabel)
      : button.dataset.idleHtml;
    delete button.dataset.idleHtml;
  }
}

function bindBusyIconRefresh() {
  busyIconRefresh = null;
}

function formatEditable(value) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "";
    return String(Math.round(value * 10) / 10).replace(".", ",");
  }
  return String(value);
}

function modalFocus(selector = "[data-autofocus]") {
  window.requestAnimationFrame(() => {
    const target =
      dialogEl.querySelector(selector) ??
      dialogEl.querySelector("button, input, [tabindex]");
    try {
      target?.focus({ preventScroll: true });
    } catch {
      /* ignore */
    }
  });
}

/* -------------------------------------------------------------------------- */
/*                                   Boot                                     */
/* -------------------------------------------------------------------------- */

function bootMarkup() {
  return `
    <div class="boot" role="status" aria-live="polite">
      <div class="boot-brand">
        <img src="./assets/mark.svg" alt="" width="40" height="40">
        <span>GigaFlow</span>
        <em>Питание</em>
      </div>
      <div class="boot-skeleton" aria-hidden="true">
        <div class="sk sk-greeting"></div>
        <div class="sk sk-actions"><i></i><i></i><i></i></div>
        <div class="sk sk-hero"></div>
        <div class="sk sk-list"></div>
      </div>
      <p class="boot-caption">Загружаем дневник…</p>
    </div>`;
}

function errorMarkup() {
  const error = state.error ?? {
    code: "ERROR",
    title: "Что-то пошло не так",
    message: "Попробуйте ещё раз.",
  };
  const noTelegram = error.code === "NO_TELEGRAM";
  return `
    <div class="state-screen" role="alert">
      <div class="state-brand"><img src="./assets/mark.svg" alt="" width="28" height="28">GigaFlow Питание</div>
      <div class="state-art">${icon(noTelegram ? "leaf" : "warning-circle")}</div>
      <h1 class="state-title">${escapeHtml(error.title)}</h1>
      <p class="state-text">${escapeHtml(error.message)}</p>
      ${noTelegram ? "" : `<button class="primary-btn" type="button" data-action="retry-boot">${icon("arrow-clockwise")}<span>Попробовать снова</span></button>`}
      ${noTelegram ? "" : `<p class="state-text">Если не помогает, закройте и снова откройте приложение из Telegram.</p>`}
    </div>`;
}

function renderChrome() {
  const showChrome = state.screen === "app";
  navEl.hidden = !showChrome;
  if (!showChrome) return;
  const items = [
    { view: "home", label: "Дневник", icon: "calendar-blank" },
    { view: "progress", label: "Прогресс", icon: "chart-line-up" },
    { view: "profile", label: "Профиль", icon: "user" },
  ];
  navEl.innerHTML = items
    .map(
      (item) => `
      <button class="nav-item" type="button" data-action="switch-view" data-view="${item.view}" ${state.view === item.view ? 'aria-current="page"' : ""}>
        ${icon(item.icon)}<span>${item.label}</span>
      </button>`,
    )
    .join("");
}

function renderScreen() {
  if (state.screen === "boot") {
    appEl.innerHTML = bootMarkup();
  } else if (state.screen === "error") {
    appEl.innerHTML = errorMarkup();
  } else if (state.screen === "onboarding") {
    renderOnboarding();
  } else {
    renderMain();
  }
  renderChrome();
}

function renderMain({ preserveScroll = false, scrollTop = false } = {}) {
  const y = window.scrollY;
  if (state.view === "home") appEl.innerHTML = homeMarkup();
  else if (state.view === "progress") appEl.innerHTML = progressMarkup();
  else appEl.innerHTML = profileMarkup();
  renderChrome();
  if (scrollTop) window.scrollTo(0, 0);
  else if (preserveScroll)
    window.requestAnimationFrame(() => window.scrollTo(0, y));
  if (state.view === "home") afterHomeRender();
}

async function boot() {
  state.screen = "boot";
  state.error = null;
  state.today = todayISO();
  renderScreen();
  const tg = getTelegram();
  if (!tg || !getInitData()) {
    state.screen = "error";
    state.error = {
      code: "NO_TELEGRAM",
      title: "Откройте через Telegram",
      message:
        "Это дневник питания GigaFlow. Он работает внутри Telegram: напишите боту GigaFlow и нажмите кнопку «Питание».",
    };
    renderScreen();
    return;
  }
  try {
    const data = await api(
      `/bootstrap?date=${encodeURIComponent(state.today)}`,
    );
    state.user = data.user;
    state.profile = data.profile;
    state.targets = data.targets;
    state.commonFoods = data.commonFoods ?? [];
    state.savedFoods = data.savedFoods ?? [];
    state.day = data.day;
    state.selectedDate = data.day?.date ?? state.today;
    state.view = "home";
    state.stats = null;
    state.statsError = "";
    if (!state.profile) {
      startOnboarding("create");
    } else {
      state.screen = "app";
      renderScreen();
    }
  } catch (error) {
    state.screen = "error";
    state.error = {
      code: error?.code ?? "ERROR",
      title:
        error?.code === "NO_TELEGRAM"
          ? "Откройте через Telegram"
          : "Не получилось загрузить дневник",
      message: error?.message ?? "Проверьте интернет и попробуйте ещё раз.",
    };
    renderScreen();
  }
}

/* -------------------------------------------------------------------------- */
/*                                 Onboarding                                 */
/* -------------------------------------------------------------------------- */

function emptyOnboardingData() {
  return {
    sex: null,
    age: 28,
    heightCm: 170,
    weightKg: 70,
    goal: "maintain",
    activity: "moderate",
    targetWeightKg: "",
  };
}

function validAge(value) {
  const raw = String(value ?? "").trim();
  if (!/^\d+$/.test(raw)) return false;
  const age = Number(raw);
  return Number.isInteger(age) && age >= 14 && age <= 100;
}

function validHeight(value) {
  const raw = String(value ?? "")
    .trim()
    .replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(raw)) return false;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 120 && n <= 230;
}

function validWeight(value) {
  const raw = String(value ?? "").trim();
  if (raw === "") return false;
  const n = parseDecimal(value);
  return Number.isFinite(n) && n >= 30 && n <= 300;
}

function validGoal(value) {
  return Object.prototype.hasOwnProperty.call(GOAL_META, value);
}

function validActivity(value) {
  return Object.prototype.hasOwnProperty.call(ACTIVITY_META, value);
}

function validTarget(value) {
  const raw = String(value ?? "").trim();
  if (raw === "") return true;
  return validWeight(raw);
}

function validSexStep(data) {
  return ["male", "female"].includes(data.sex) && validAge(data.age);
}

function validMetricsStep(data) {
  return validHeight(data.heightCm) && validWeight(data.weightKg);
}

function validGoalStep(data) {
  return validGoal(data.goal) && validTarget(data.targetWeightKg);
}

function obCanProceed() {
  const ob = state.ob;
  if (!ob) return false;
  const d = ob.data;
  if (ob.step === 0) return true;
  if (ob.step === 1) return validSexStep(d);
  if (ob.step === 2) return validMetricsStep(d);
  if (ob.step === 3) return validGoalStep(d);
  if (ob.step === 4) return validActivity(d.activity);
  if (ob.step === 5) {
    return (
      validSexStep(d) &&
      validMetricsStep(d) &&
      validGoalStep(d) &&
      validActivity(d.activity)
    );
  }
  return false;
}

function normalizedOnboarding() {
  const d = state.ob.data;
  const result = {
    sex: d.sex,
    age: Number(String(d.age).trim()),
    heightCm:
      Math.round(Number(String(d.heightCm).trim().replace(",", ".")) * 10) / 10,
    weightKg: Math.round(parseDecimal(d.weightKg) * 10) / 10,
    goal: d.goal,
    activity: d.activity,
  };
  const target = String(d.targetWeightKg ?? "").trim();
  if (target !== "")
    result.targetWeightKg = Math.round(parseDecimal(target) * 10) / 10;
  return result;
}

function readDraft() {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null");
    if (!raw || typeof raw !== "object" || !raw.data) return null;
    const data = { ...emptyOnboardingData(), ...raw.data };
    let step = Number(raw.step);
    if (!Number.isInteger(step) || step < 1 || step > 5) step = 1;
    if (step >= 2 && !validSexStep(data)) step = 1;
    if (step >= 3 && (!validSexStep(data) || !validMetricsStep(data))) step = 2;
    if (step >= 4 && !validGoalStep(data)) step = 3;
    if (step >= 5 && !validActivity(data.activity)) step = 4;
    return { mode: "create", step, data, error: "", busy: false };
  } catch {
    return null;
  }
}

function saveDraft() {
  const ob = state.ob;
  if (!ob || ob.mode !== "create") return;
  try {
    if (ob.step === 0) return;
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ step: ob.step, data: ob.data }),
    );
  } catch {
    /* приватный режим или переполненное хранилище — не мешаем онбордингу */
  }
}

function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

function startOnboarding(mode) {
  if (mode === "edit" && state.profile) {
    const p = state.profile;
    state.ob = {
      mode: "edit",
      step: 1,
      data: {
        sex: p.sex,
        age: p.age,
        heightCm: p.heightCm,
        weightKg: p.weightKg,
        goal: p.goal,
        activity: p.activity,
        targetWeightKg: p.targetWeightKg ?? "",
      },
      error: "",
      busy: false,
    };
  } else {
    state.ob = readDraft() ?? {
      mode: "create",
      step: 0,
      data: emptyOnboardingData(),
      error: "",
      busy: false,
    };
  }
  state.screen = "onboarding";
  renderScreen();
  window.scrollTo(0, 0);
}

function welcomePointsMarkup() {
  const points = [
    { icon: "camera", title: "Фото блюда", text: "Калории и БЖУ по снимку" },
    {
      icon: "barcode",
      title: "Штрихкод",
      text: "Состав и порция из базы продуктов",
    },
    {
      icon: "chart-line-up",
      title: "Дневник и прогресс",
      text: "Норма, приёмы пищи и динамика по дням",
    },
  ];
  return `<ul class="welcome-points" aria-label="Что умеет GigaFlow">${points
    .map(
      (point) =>
        `<li>${icon(point.icon)}<span><b>${point.title}</b>${point.text}</span></li>`,
    )
    .join("")}</ul>`;
}

function sexCardsMarkup(data) {
  return `<div class="choice-grid" role="group" aria-label="Пол">${[
    "male",
    "female",
  ]
    .map(
      (sex) => `
      <button class="choice-card" type="button" data-action="ob-sex" data-value="${sex}" aria-pressed="${data.sex === sex}">
        <span class="choice-ic">${icon(SEX_META[sex].icon)}</span>
        <b>${SEX_META[sex].title}</b>
        <span class="choice-check">${icon("check")}</span>
      </button>`,
    )
    .join("")}</div>`;
}

function choiceRowsMarkup(kind, meta, selected) {
  return `<div class="choice-list" role="group" aria-label="${kind === "goal" ? "Цель" : "Активность"}">${Object.entries(
    meta,
  )
    .map(
      ([value, item]) => `
      <button class="choice-row" type="button" data-action="ob-${kind}" data-value="${value}" aria-pressed="${selected === value}">
        <span class="row-ic">${icon(item.icon)}</span>
        <span class="row-text"><b>${item.title}</b><small>${item.desc}</small></span>
        <span class="radio-dot">${icon("check")}</span>
      </button>`,
    )
    .join("")}</div>`;
}

function stepperNumberButton(field, delta, label) {
  return `<button class="step-btn" type="button" data-action="ob-num" data-field="${field}" data-delta="${delta}" aria-label="${label}">${icon(delta < 0 ? "minus" : "plus")}</button>`;
}

function onboardingStepMarkup() {
  const ob = state.ob;
  const d = ob.data;
  if (ob.step === 0) {
    return `
      <section class="ob-step welcome-step" aria-labelledby="ob-title">
        <h1 class="ob-title welcome-title" id="ob-title">Еда под контролем, без таблиц и рутины</h1>
        <p class="ob-sub">Сфотографируйте блюдо или отсканируйте штрихкод — GigaFlow посчитает калории и БЖУ.</p>
        ${welcomePointsMarkup()}
      </section>`;
  }
  if (ob.step === 1) {
    return `
      <section class="ob-step" aria-labelledby="ob-title">
        <h1 class="ob-title" id="ob-title">Расскажите немного о себе</h1>
        <p class="ob-sub">Пол и возраст нужны, чтобы понять, сколько энергии тело тратит в покое.</p>
        <div class="ob-content">
          ${sexCardsMarkup(d)}
          <div class="stepper-card">
            <span class="field-label" id="ob-age-label">Возраст</span>
            <div class="stepper-row">
              ${stepperNumberButton("age", -1, "Уменьшить возраст")}
              <span class="stepper-value" data-fit="${escapeHtml(formatEditable(d.age))}">
                <input class="big-input" id="ob-age" type="text" size="1" inputmode="numeric" maxlength="3" autocomplete="off" data-ob-field="age" value="${escapeHtml(formatEditable(d.age))}" aria-labelledby="ob-age-label">
                <span class="unit">лет</span>
              </span>
              ${stepperNumberButton("age", 1, "Увеличить возраст")}
            </div>
          </div>
        </div>
      </section>`;
  }
  if (ob.step === 2) {
    return `
      <section class="ob-step" aria-labelledby="ob-title">
        <h1 class="ob-title" id="ob-title">Рост и вес</h1>
        <p class="ob-sub">По ним посчитаем норму калорий и белков. Вес можно изменить в любой момент.</p>
        <div class="ob-content">
          <div class="metric-grid">
            <div class="metric-card">
              <span class="metric-name">${icon("ruler")}Рост</span>
              <div class="metric-value" data-fit="${escapeHtml(formatEditable(d.heightCm))}">
                <input type="text" size="1" inputmode="numeric" maxlength="3" autocomplete="off" data-ob-field="heightCm" value="${escapeHtml(formatEditable(d.heightCm))}" aria-label="Рост, сантиметры">
                <span class="unit">см</span>
              </div>
              <div class="metric-steppers">
                ${stepperNumberButton("heightCm", -1, "Уменьшить рост")}
                ${stepperNumberButton("heightCm", 1, "Увеличить рост")}
              </div>
            </div>
            <div class="metric-card">
              <span class="metric-name">${icon("scales")}Вес</span>
              <div class="metric-value" data-fit="${escapeHtml(formatEditable(d.weightKg))}">
                <input type="text" size="1" inputmode="decimal" maxlength="5" autocomplete="off" data-ob-field="weightKg" value="${escapeHtml(formatEditable(d.weightKg))}" aria-label="Вес, килограммы">
                <span class="unit">кг</span>
              </div>
              <div class="metric-steppers">
                ${stepperNumberButton("weightKg", -0.5, "Уменьшить вес")}
                ${stepperNumberButton("weightKg", 0.5, "Увеличить вес")}
              </div>
            </div>
          </div>
          <p class="form-hint">Например: рост 170 см, вес 70 кг. Шаг веса — 0,5 кг.</p>
        </div>
      </section>`;
  }
  if (ob.step === 3) {
    const showTarget = d.goal === "lose" || d.goal === "gain";
    return `
      <section class="ob-step" aria-labelledby="ob-title">
        <h1 class="ob-title" id="ob-title">Какая у вас цель?</h1>
        <p class="ob-sub">От неё зависит норма калорий: небольшой дефицит, баланс или профицит.</p>
        <div class="ob-content">
          ${choiceRowsMarkup("goal", GOAL_META, d.goal)}
          ${
            showTarget
              ? `<div class="inline-metric">
                  <label for="ob-target">Целевой вес<small>Необязательно</small></label>
                  <input id="ob-target" type="text" inputmode="decimal" maxlength="5" autocomplete="off" data-ob-field="targetWeightKg" value="${escapeHtml(formatEditable(d.targetWeightKg))}" placeholder="не задан" aria-label="Целевой вес, килограммы">
                  <span>кг</span>
                </div>`
              : ""
          }
        </div>
      </section>`;
  }
  if (ob.step === 4) {
    return `
      <section class="ob-step" aria-labelledby="ob-title">
        <h1 class="ob-title" id="ob-title">Сколько вы двигаетесь?</h1>
        <p class="ob-sub">Выберите то, что похоже на обычную неделю, а не на самую активную.</p>
        <div class="ob-content">${choiceRowsMarkup("activity", ACTIVITY_META, d.activity)}</div>
      </section>`;
  }
  const t = calculateTargets(normalizedOnboarding());
  const goalText =
    d.goal === "lose"
      ? `Дефицит 15% от поддержания: ${formatNumber(t.tdee)} ккал в день.`
      : d.goal === "gain"
        ? `Профицит 10% к поддержанию: ${formatNumber(t.tdee)} ккал в день.`
        : "Столько нужно, чтобы вес оставался стабильным.";
  const goalLabel =
    d.goal === "lose"
      ? "Похудение"
      : d.goal === "gain"
        ? "Набор массы"
        : "Поддержание";
  return `
    <section class="ob-step ob-result" aria-labelledby="ob-title">
      <h1 class="ob-title" id="ob-title">Ваша норма готова</h1>
      <p class="ob-sub">Можно начинать вести дневник. Параметры и норму всегда можно изменить в профиле.</p>
      <div class="result-card">
        <div class="result-label">Ваша дневная норма</div>
        <div class="result-kcal"><span class="countup" data-count-to="${t.kcal}">${formatNumber(t.kcal)}</span><small>ккал</small></div>
        <p class="result-goal">${goalText}</p>
        <div class="result-macros">
          <div class="result-macro"><b>${formatNumber(t.proteinG)} г</b><span>Белки</span></div>
          <div class="result-macro"><b>${formatNumber(t.fatG)} г</b><span>Жиры</span></div>
          <div class="result-macro"><b>${formatNumber(t.carbsG)} г</b><span>Углеводы</span></div>
        </div>
      </div>
      <div class="breakdown-card">
        <div class="breakdown-row"><span>Базовый обмен</span><b>${formatNumber(t.bmr)} ккал</b></div>
        <div class="breakdown-row"><span>С активностью ×${String(t.activityFactor).replace(".", ",")}</span><b>${formatNumber(t.tdee)} ккал</b></div>
        <div class="breakdown-row"><span>Цель: ${goalLabel}${t.adjustmentPct ? `, ${t.adjustmentPct > 0 ? "+" : "−"}${Math.abs(t.adjustmentPct)}%` : ""}</span><b>${formatNumber(t.kcal)} ккал</b></div>
      </div>
      <p class="breakdown-note">Расчёт по формуле Миффлина–Сан Жеора. Это ориентир, а не медицинская рекомендация. При беременности, болезнях или ограничениях в питании обсудите норму с врачом.</p>
    </section>`;
}

function onboardingMarkup() {
  const ob = state.ob;
  const step = ob.step;
  const isEdit = ob.mode === "edit";
  const top =
    step === 0
      ? `<div class="ob-top">
          <div class="brand-mini"><img src="./assets/mark.svg" alt="" width="28" height="28"><span>GigaFlow</span></div>
          <div class="ob-top-side"></div>
        </div>`
      : `<div class="ob-top">
          <button class="icon-btn" type="button" data-action="ob-back" aria-label="Назад">${icon("arrow-left")}</button>
          <div class="ob-progress">
            <span class="ob-step-label">Шаг ${step} из 5</span>
            <div class="ob-segments" aria-hidden="true">${[1, 2, 3, 4, 5]
              .map((n) => `<i class="${n <= step ? "on" : ""}"></i>`)
              .join("")}</div>
          </div>
        </div>`;
  const can = obCanProceed();
  const label =
    step === 0
      ? "Начать"
      : step < 5
        ? "Далее"
        : isEdit
          ? ob.busy
            ? "Сохраняю…"
            : "Сохранить изменения"
          : ob.busy
            ? "Создаю дневник…"
            : "Начать дневник";
  const buttonIcon = step === 0 || step === 5 ? "arrow-right" : "arrow-right";
  return `
    <div class="onboarding">
      ${top}
      <div class="ob-body">${onboardingStepMarkup()}</div>
      <div class="ob-footer">
        ${
          ob.error
            ? `<p class="form-error" role="alert">${icon("warning-circle")}<span>${escapeHtml(ob.error)}</span></p>`
            : ""
        }
        <button class="primary-btn" type="button" data-action="ob-next" ${!can || ob.busy ? "disabled" : ""}>
          <span>${escapeHtml(label)}</span>${ob.busy ? `<span class="spinner" aria-hidden="true"></span>` : icon(buttonIcon)}
        </button>
        ${step === 0 ? `<p class="ob-footnote">Около 30 секунд, без регистрации</p>` : ""}
      </div>
    </div>`;
}

function animateCountUps(root = appEl) {
  if (reducedMotion) return;
  const el = root.querySelector(".countup");
  if (!el) return;
  const to = Number(el.dataset.countTo);
  if (!Number.isFinite(to)) return;
  const duration = 820;
  const start = performance.now();
  const step = (now) => {
    const t = clamp((now - start) / duration, 0, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = formatNumber(Math.round(to * eased));
    if (t < 1) window.requestAnimationFrame(step);
    else el.textContent = formatNumber(to);
  };
  window.requestAnimationFrame(step);
}

function renderOnboarding() {
  appEl.innerHTML = onboardingMarkup();
  renderChrome();
  animateCountUps();
}

function updateOnboardingCta() {
  const button = appEl.querySelector('[data-action="ob-next"]');
  if (button) button.disabled = !obCanProceed() || Boolean(state.ob?.busy);
}

function obNormalizeField(field, raw) {
  const text = String(raw ?? "");
  if (field === "age" || field === "heightCm")
    return text.replace(/[^\d]/g, "");
  return text;
}

function syncFitValue(input) {
  const value = input.closest(".stepper-value, .metric-value");
  if (value) value.dataset.fit = input.value;
}

function obStepNumber(field, delta) {
  const ob = state.ob;
  if (!ob) return;
  const d = ob.data;
  const current = parseDecimal(d[field]);
  const base = Number.isFinite(current)
    ? current
    : field === "age"
      ? 28
      : field === "heightCm"
        ? 170
        : 70;
  let next;
  if (field === "age") next = clamp(Math.round(base + delta), 14, 100);
  else if (field === "heightCm")
    next = clamp(Math.round(base + delta), 120, 230);
  else if (field === "weightKg")
    next = clamp(Math.round((base + delta) * 2) / 2, 30, 300);
  else return;
  d[field] = field === "weightKg" ? Math.round(next * 10) / 10 : next;
  const input = appEl.querySelector(`[data-ob-field="${field}"]`);
  if (input) {
    input.value = formatEditable(d[field]);
    syncFitValue(input);
  }
  saveDraft();
  updateOnboardingCta();
  haptic("selection");
}

function obBack() {
  const ob = state.ob;
  if (!ob) return;
  if (ob.mode === "edit" && ob.step <= 1) {
    state.ob = null;
    state.screen = "app";
    renderScreen();
    return;
  }
  if (ob.step > 0) {
    ob.step -= 1;
    ob.error = "";
    saveDraft();
    renderOnboarding();
    window.scrollTo(0, 0);
  }
}

async function finishOnboarding() {
  const ob = state.ob;
  if (!ob || ob.busy || !obCanProceed()) return;
  ob.busy = true;
  ob.error = "";
  renderOnboarding();
  try {
    const body = normalizedOnboarding();
    const data = await api("/profile", { method: "PUT", body });
    const mode = ob.mode;
    state.profile = data.profile;
    state.targets = data.targets;
    state.stats = null;
    state.statsError = "";
    state.ob = null;
    state.screen = "app";
    if (mode === "create") {
      clearDraft();
      state.view = "home";
      state.selectedDate = state.today;
      state.day =
        state.day?.date === state.today
          ? state.day
          : {
              date: state.today,
              entries: [],
              totals: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
            };
      renderMain({ scrollTop: true });
      showToast("Дневник готов. Приятного аппетита!");
    } else {
      state.view = "profile";
      renderMain({ scrollTop: true });
      showToast("Параметры обновлены");
    }
    haptic("success");
  } catch (error) {
    if (!state.ob) return;
    state.ob.busy = false;
    state.ob.error =
      error?.message ??
      "Не получилось сохранить параметры. Попробуйте ещё раз.";
    renderOnboarding();
    haptic("error");
  }
}

async function obNext() {
  const ob = state.ob;
  if (!ob || ob.busy || !obCanProceed()) return;
  if (ob.step < 5) {
    ob.step += 1;
    ob.error = "";
    saveDraft();
    renderOnboarding();
    window.scrollTo(0, 0);
    haptic("selection");
    return;
  }
  await finishOnboarding();
}

/* -------------------------------------------------------------------------- */
/*                            Main shell: Home view                           */
/* -------------------------------------------------------------------------- */

function shareOf(value, target) {
  if (!target || target <= 0) return 0;
  return clamp((Number(value) || 0) / target, 0, 1);
}

function macroLabel(protein, fat, carbs) {
  return `Б ${formatMacro(protein)} / Ж ${formatMacro(fat)} / У ${formatMacro(carbs)}`;
}

function entrySubtitle(entry) {
  if (entry.components?.length > 1) {
    return `${formatMacro(entry.grams)} г, ${entry.components
      .map((c) => c.name)
      .slice(0, 3)
      .join(", ")}`;
  }
  const brandPart = entry.brand ? `${entry.brand}, ` : "";
  return `${brandPart}${formatMacro(entry.grams)} г, ${macroLabel(entry.totals.protein, entry.totals.fat, entry.totals.carbs)}`;
}

function circularRing(eaten, target) {
  const ratio = target > 0 ? clamp(eaten / target, 0, 1) : 0;
  const over = target > 0 && eaten > target + 1;
  const dash = RING_CIRCUMFERENCE * (1 - ratio);
  return `
    <svg viewBox="0 0 240 240" role="img" aria-label="Съедено ${formatNumber(eaten)} из ${formatNumber(target)} ккал">
      <circle class="ring-ticks" cx="120" cy="120" r="111"/>
      <circle class="ring-track" cx="120" cy="120" r="${RING_RADIUS}"/>
      <circle class="ring-progress${over ? " over" : ""}" cx="120" cy="120" r="${RING_RADIUS}" stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}" style="--ring-from:${RING_CIRCUMFERENCE.toFixed(2)};--ring-dash:${dash.toFixed(2)}"/>
    </svg>`;
}

function heroMarkup() {
  const targets = state.targets;
  const totals = state.day?.totals ?? { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  if (!targets) {
    return `<div class="hero"><div class="hero-top"><span class="hero-eyebrow">Калории</span></div><div class="hero-ring"><div class="hero-ring-inner"><span class="hero-kcal-label">Норма</span><span class="hero-kcal">—</span></div></div><p class="hero-status"><span>Заполните профиль, чтобы увидеть норму</span></p></div>`;
  }
  const eaten = totals.kcal;
  const remaining = targets.kcal - eaten;
  const ratio = targets.kcal > 0 ? eaten / targets.kcal : 0;
  let statusClass = "";
  let statusIcon = "sparkle";
  let statusText;
  if (eaten === 0) {
    statusClass = "start";
    statusIcon = "fork-knife";
    statusText = "Начните с первого блюда";
  } else if (Math.abs(remaining) <= 5) {
    statusClass = "exact";
    statusIcon = "check-circle";
    statusText = "Точно в норму. Отличный день";
  } else if (remaining > 0) {
    statusIcon = "sparkle";
    statusText = `Осталось ${formatNumber(remaining)} ккал`;
  } else {
    statusClass = "over";
    statusIcon = "warning-circle";
    statusText = `Выше нормы на ${formatNumber(Math.abs(remaining))} ккал`;
  }
  const macroDefs = [
    {
      key: "protein",
      label: "Белки",
      cls: "protein",
      target: targets.proteinG,
    },
    { key: "fat", label: "Жиры", cls: "fat", target: targets.fatG },
    { key: "carbs", label: "Углеводы", cls: "carbs", target: targets.carbsG },
  ];
  const macroHtml = macroDefs
    .map((m) => {
      const value = totals[m.key] ?? 0;
      const percent = Math.round(shareOf(value, m.target) * 100);
      return `
        <div class="hero-macro">
          <div class="hero-macro-head"><span class="macro-dot dot-${m.cls}"></span>${m.label}</div>
          <div class="hero-macro-val">${formatMacro(value)} <small>/ ${formatNumber(m.target)} г</small></div>
          <div class="hero-macro-track" role="progressbar" aria-label="${m.label}" aria-valuemin="0" aria-valuemax="${m.target}" aria-valuenow="${Math.round(value)}"><div class="hero-macro-fill fill-${m.cls}" style="width:${clamp(value / Math.max(1, m.target), 0, 1) * 100}%"></div></div>
        </div>`;
    })
    .join("");
  const planLabel =
    state.profile?.goal === "lose"
      ? "Похудение"
      : state.profile?.goal === "gain"
        ? "Набор"
        : "Баланс";
  return `
    <div class="hero">
      <div class="hero-top">
        <span class="hero-eyebrow">Калории</span>
        <span class="hero-plan">${planLabel}</span>
      </div>
      <div class="hero-ring">
        ${circularRing(eaten, targets.kcal)}
        <div class="hero-ring-inner">
          <span class="hero-kcal-label">съедено</span>
          <strong class="hero-kcal">${formatNumber(eaten)}</strong>
          <span class="hero-kcal-of">из ${formatNumber(targets.kcal)} ккал</span>
        </div>
      </div>
      <div class="hero-status ${statusClass}" role="status"><span>${icon(statusIcon)}${statusText}</span></div>
      <div class="hero-macros">${macroHtml}</div>
    </div>`;
}

function dateStripMarkup() {
  const days = [];
  for (let i = 6; i >= 0; i -= 1) days.push(addDaysISO(state.today, -i));
  if (!days.includes(state.selectedDate) && state.selectedDate < days[0])
    days.unshift(state.selectedDate);
  return `<div class="date-strip" role="group" aria-label="Выберите день">${days
    .map((iso) => {
      const date = fromISODate(iso);
      return `<button class="date-chip" type="button" data-action="select-date" data-date="${iso}" aria-pressed="${iso === state.selectedDate}" aria-label="${escapeHtml(relativeDayLabel(iso, state.today))}">
        <small>${weekdayShort(iso)}</small><b>${date.getDate()}</b>
      </button>`;
    })
    .join("")}</div>`;
}

function quickActionsMarkup() {
  return `
    <div class="quick-actions" role="group" aria-label="Добавить еду">
      <button class="quick-action photo" type="button" data-action="pick-photo" aria-label="Посчитать блюдо по фото">
        <span class="quick-action-ic">${icon("camera")}</span>
        <b>Фото</b>
      </button>
      <button class="quick-action barcode" type="button" data-action="open-barcode" aria-label="Найти продукт по штрихкоду">
        <span class="quick-action-ic">${icon("barcode")}</span>
        <b>Штрихкод</b>
      </button>
      <button class="quick-action manual" type="button" data-action="open-manual" aria-label="Добавить блюдо вручную">
        <span class="quick-action-ic">${icon("pencil-simple")}</span>
        <b>Вручную</b>
      </button>
    </div>`;
}

function mealsMarkup() {
  const entries = state.day?.entries ?? [];
  const empty = entries.length === 0;
  const mealSections = MEAL_TYPES.map((type) => {
    const list = entries.filter((entry) => entry.type === type);
    const kcal = list.reduce(
      (sum, entry) => sum + (entry.totals?.kcal ?? 0),
      0,
    );
    const rows = list
      .map(
        (entry) => `
        <button class="entry-row" type="button" data-action="open-entry" data-id="${escapeHtml(entry.id)}">
          <span class="entry-info">
            <span class="entry-name">${escapeHtml(entry.name)}</span>
            <span class="entry-sub">${escapeHtml(entrySubtitle(entry))}</span>
          </span>
          <span class="entry-kcal">${formatNumber(entry.totals.kcal)}<small> ккал</small></span>
          <span class="entry-chevron">${icon("caret-right")}</span>
        </button>`,
      )
      .join("");
    return `
      <section class="meal" aria-label="${MEAL_LABELS[type]}">
        <div class="meal-head">
          <span class="meal-ic ${type}">${icon(MEAL_ICONS[type])}</span>
          <span class="meal-title"><b>${MEAL_LABELS[type]}</b><small>${list.length ? `${formatNumber(kcal)} ккал` : "Пока пусто"}</small></span>
          <button class="meal-add" type="button" data-action="add-to-meal" data-meal="${type}" aria-label="Добавить в «${MEAL_LABELS[type]}»">${icon("plus")}</button>
        </div>
        ${rows ? `<div class="meal-entries">${rows}</div>` : ""}
      </section>`;
  }).join("");
  const totalKcal = entries.reduce(
    (sum, entry) => sum + (entry.totals?.kcal ?? 0),
    0,
  );
  return `
    <div class="meals-card">
      <div class="section-head">
        <h2>Приёмы пищи</h2>
        <span>${entries.length ? `${formatNumber(entries.length)} ${plural(entries.length, "запись", "записи", "записей")}, ${formatNumber(totalKcal)} ккал` : "Дневник дня"}</span>
      </div>
      ${empty ? `<div class="meals-empty">${icon("leaf")}<span>Пока пусто. Начните с фото блюда или отсканируйте штрихкод упаковки.</span></div>` : ""}
      ${mealSections}
    </div>`;
}

function homeSkeletonMarkup() {
  return `
    <div class="sk sk-actions" aria-hidden="true" style="margin-top:13px"><i></i><i></i><i></i></div>
    <div class="sk sk-hero" aria-hidden="true" style="margin-top:13px"></div>
    <div class="sk sk-list" aria-hidden="true" style="margin-top:13px"></div>`;
}

function homeHeaderMarkup() {
  const user = state.user;
  const heading = `${greetingFor()}, ${user?.firstName || "друг"}!`;
  const todayLabel =
    state.selectedDate === state.today
      ? `Сегодня, ${dayMonth(state.today)}`
      : capitalize(formatDateLong(state.selectedDate));
  return `
    <header class="app-header">
      <div class="brand"><img src="./assets/mark.svg" alt="" width="29" height="29"><span>GigaFlow</span><em>Питание</em></div>
      <button class="avatar-btn" type="button" data-action="switch-view" data-view="profile" aria-label="Открыть профиль">${escapeHtml(initialOf(user?.firstName))}</button>
    </header>
    ${dateStripMarkup()}
    <div class="home-intro">
      <p class="home-date">${escapeHtml(todayLabel)}</p>
      <h1 class="home-title">${escapeHtml(heading)}</h1>
    </div>`;
}

function homeMarkup() {
  const dayReady = state.day && state.day.date === state.selectedDate;
  const body = dayReady
    ? `${quickActionsMarkup()}${heroMarkup()}${mealsMarkup()}`
    : homeSkeletonMarkup();
  return `<main class="screen home-screen">${homeHeaderMarkup()}${body}</main>`;
}

function afterHomeRender() {
  const selected = appEl.querySelector('.date-chip[aria-pressed="true"]');
  if (selected) {
    const strip = selected.closest(".date-strip");
    if (strip) {
      const left =
        selected.offsetLeft - strip.clientWidth / 2 + selected.clientWidth / 2;
      strip.scrollTo({
        left: Math.max(0, left),
        behavior: reducedMotion ? "auto" : "smooth",
      });
    }
  }
}

async function loadDay(date, { preserve = true } = {}) {
  const token = ++state.dayToken;
  state.selectedDate = date;
  state.dayLoading = true;
  state.day = null;
  if (state.view === "home") renderMain({ preserveScroll: preserve });
  try {
    const data = await api(`/diary?date=${encodeURIComponent(date)}`);
    if (token !== state.dayToken) return;
    state.day = { date: data.date, entries: data.entries, totals: data.totals };
    state.targets = data.targets ?? state.targets;
    state.dayLoading = false;
    if (state.view === "home") renderMain({ preserveScroll: preserve });
  } catch (error) {
    if (token !== state.dayToken) return;
    state.dayLoading = false;
    state.day = null;
    showToast(error?.message ?? "Не получилось загрузить день.", "error");
    if (state.view === "home") renderMain({ preserveScroll: preserve });
  }
}

/* -------------------------------------------------------------------------- */
/*                               Progress screen                              */
/* -------------------------------------------------------------------------- */

function pageBrandHeaderMarkup(right = "") {
  return `
    <header class="app-header">
      <div class="brand"><img src="./assets/mark.svg" alt="" width="29" height="29"><span>GigaFlow</span><em>Питание</em></div>
      ${right}
    </header>`;
}

function avatarButtonMarkup() {
  return `<button class="avatar-btn" type="button" data-action="switch-view" data-view="profile" aria-label="Открыть профиль">${escapeHtml(initialOf(state.user?.firstName))}</button>`;
}

function progressSkeletonMarkup() {
  return `
    <div class="sk sk-hero" aria-hidden="true"></div>
    <div class="sk skeleton-card" aria-hidden="true"></div>
    <div class="sk skeleton-card" aria-hidden="true" style="height:118px"></div>`;
}

function statsSummary(stats) {
  const days = stats?.days ?? [];
  const last7 = days.slice(-7);
  const loggedLast7 = last7.filter((d) => d.count > 0);
  const loggedAll = days.filter((d) => d.count > 0);
  const useWeek = loggedLast7.length > 0;
  const sample = useWeek ? loggedLast7 : loggedAll;
  const periodDays = useWeek ? 7 : 14;
  const avg = sample.length
    ? Math.round(sample.reduce((sum, d) => sum + d.kcal, 0) / sample.length)
    : 0;
  const target = stats?.targets?.kcal ?? null;
  const deltaPct =
    target && sample.length
      ? Math.round(((avg - target) / target) * 100)
      : null;
  const totalEntries = days.reduce((sum, d) => sum + (d.count ?? 0), 0);
  return {
    last7,
    loggedLast7,
    loggedAll,
    useWeek,
    periodDays,
    avg,
    target,
    deltaPct,
    totalEntries,
    loggedPeriod: sample.length,
  };
}

function deltaPill(deltaPct) {
  if (deltaPct === null) {
    return `<span class="stats-delta">${icon("sparkle")}Среднее по дням с записями</span>`;
  }
  const abs = Math.abs(deltaPct);
  if (abs <= 2) {
    return `<span class="stats-delta good">${icon("check-circle")}Почти ровно в норме</span>`;
  }
  const under = deltaPct < 0;
  const cls = Math.abs(deltaPct) > 10 ? (under ? "warn" : "over") : "good";
  const word = under ? "ниже" : "выше";
  const iconName =
    abs > 10 ? "warning-circle" : under ? "trend-down" : "trend-up";
  return `<span class="stats-delta ${cls}">${icon(iconName)}${abs}% ${word} нормы</span>`;
}

function chartMarkup(summary) {
  const { last7, target, loggedLast7 } = summary;
  if (!loggedLast7.length) {
    return `
      <div class="chart-card">
        <div class="chart-head"><h2>Калории по дням</h2></div>
        <p class="chart-empty-note">За последние 7 дней записей нет. Выберите день из списка ниже, чтобы открыть его дневник.</p>
      </div>`;
  }
  const maxKcal = Math.max(target ?? 0, ...last7.map((d) => d.kcal || 0), 1);
  const scaleMax = Math.max((target ?? 0) * 1.25, maxKcal * 1.06, 100);
  const plotHeight = 162;
  const maxBarPx = 148;
  const targetPx = target ? (target / scaleMax) * maxBarPx : 0;
  const bars = last7
    .map((d) => {
      const kcal = d.kcal || 0;
      let cls = "under";
      if (!d.count) cls = "zero";
      else if (target && kcal > target * 1.1) cls = "over";
      else if (target && kcal >= target * 0.85) cls = "good";
      const height = d.count
        ? Math.max(6, Math.round((kcal / scaleMax) * maxBarPx))
        : 3;
      const label = d.count
        ? `${capitalize(relativeDayLabel(d.date, state.today))}: ${formatNumber(kcal)} ккал`
        : `${capitalize(relativeDayLabel(d.date, state.today))}: нет записей`;
      return `
        <button class="bar-col" type="button" data-action="open-day" data-date="${d.date}" aria-label="${escapeHtml(label)}">
          <span class="bar-wrap"><span class="bar ${cls}" style="height:${height}px"></span></span>
        </button>`;
    })
    .join("");
  const labels = last7
    .map((d) => {
      const date = fromISODate(d.date);
      const isToday = d.date === state.today;
      return `<span class="bar-label${isToday ? " today" : ""}"><b>${isToday ? "сегодня" : weekdayShort(d.date)}</b><span>${date.getDate()}</span></span>`;
    })
    .join("");
  return `
    <div class="chart-card">
      <div class="chart-head">
        <h2>Калории по дням</h2>
        <div class="chart-legend" aria-hidden="true">
          <span class="legend-item"><i class="legend-swatch"></i>съедено</span>
          <span class="legend-item"><i class="legend-target"></i>норма</span>
        </div>
      </div>
      <div class="chart" role="group" aria-label="Калории за последние 7 дней">
        <div class="chart-plot" style="height:${plotHeight}px">
          ${target ? `<div class="target-line" style="bottom:${Math.min(targetPx, plotHeight - 12).toFixed(1)}px"><span>${formatNumber(target)} ккал</span></div>` : ""}
          <div class="chart-bars">${bars}</div>
        </div>
        <div class="chart-labels">${labels}</div>
      </div>
    </div>`;
}

function progressBodyMarkup() {
  const stats = state.stats;
  if (!stats) {
    if (state.statsError) {
      return `
        <div class="stats-error" role="alert">
          ${icon("warning-circle")}
          <p>${escapeHtml(state.statsError)}</p>
          <button class="secondary-btn" type="button" data-action="retry-stats">${icon("arrow-clockwise")}<span>Попробовать снова</span></button>
        </div>`;
    }
    return progressSkeletonMarkup();
  }
  if (summaryEmpty(stats)) {
    return `
      <div class="empty-panel">
        <div class="empty-art">${icon("chart-line-up")}</div>
        <h2>Здесь появится ваша динамика</h2>
        <p>Добавьте первый приём пищи, и вы увидите, как калории складываются в недельную картину.</p>
        <button class="primary-btn" type="button" data-action="go-home">${icon("fork-knife")}<span>К дневнику</span></button>
      </div>`;
  }
  const summary = statsSummary(stats);
  const recent = stats.days
    .slice()
    .reverse()
    .filter((d) => d.count > 0)
    .slice(0, 8);
  const targetCell = stats.targets
    ? `<b>${formatNumber(stats.targets.kcal)}</b><span>ккал — ваша норма</span>`
    : `<b>—</b><span>норма не задана</span>`;
  return `
    <div class="stats-hero">
      <div class="stats-eyebrow">Среднее за ${summary.useWeek ? 7 : 14} дней</div>
      <div class="stats-avg"><b>${formatNumber(summary.avg)}</b><span>ккал в день</span></div>
      ${deltaPill(summary.deltaPct)}
      <div class="stats-mini">
        <div><b>${summary.loggedPeriod} / ${summary.periodDays}</b><span>дней с записями</span></div>
        <div><b>${summary.totalEntries}</b><span>${plural(summary.totalEntries, "запись", "записи", "записей")} за 14 дней</span></div>
        <div>${targetCell}</div>
      </div>
    </div>
    ${chartMarkup(summary)}
    ${
      recent.length
        ? `<div class="recent-card">
            <div class="section-head"><h2>Последние дни</h2><span>нажмите, чтобы открыть</span></div>
            ${recent
              .map(
                (d) => `
                <button class="recent-row" type="button" data-action="open-day" data-date="${d.date}">
                  <span class="recent-date"><b>${escapeHtml(relativeDayLabel(d.date, state.today))}</b><small>${escapeHtml(macroLabel(d.protein, d.fat, d.carbs))} г</small></span>
                  <span class="recent-kcal">${formatNumber(d.kcal)}<small> ккал</small></span>
                  <span class="entry-chevron">${icon("caret-right")}</span>
                </button>`,
              )
              .join("")}
          </div>`
        : ""
    }`;
}

function summaryEmpty(stats) {
  return !stats?.days?.some((d) => d.count > 0);
}

function progressMarkup() {
  return `
    <main class="screen progress-screen">
      ${pageBrandHeaderMarkup(avatarButtonMarkup())}
      <h1 class="page-title">Прогресс</h1>
      <p class="page-sub">Спокойный взгляд на две недели питания — без оценки и чувства вины.</p>
      ${progressBodyMarkup()}
    </main>`;
}

async function loadStats() {
  const token = ++state.statsToken;
  state.statsLoading = true;
  state.statsError = "";
  if (state.view === "progress") renderMain({ preserveScroll: true });
  try {
    const data = await api(
      `/stats?end=${encodeURIComponent(state.today)}&days=14`,
    );
    if (token !== state.statsToken) return;
    state.stats = data;
    state.statsLoading = false;
    if (state.view === "progress") renderMain({ preserveScroll: true });
  } catch (error) {
    if (token !== state.statsToken) return;
    state.statsLoading = false;
    state.statsError =
      error?.message ?? "Не получилось загрузить прогресс. Попробуйте ещё раз.";
    if (state.view === "progress") renderMain({ preserveScroll: true });
  }
}

/* -------------------------------------------------------------------------- */
/*                               Profile screen                               */
/* -------------------------------------------------------------------------- */

function profileBreakdown(t, profile) {
  const goalLabel = GOAL_META[profile.goal]?.title ?? "";
  const adj = t.adjustmentPct
    ? `, ${t.adjustmentPct > 0 ? "+" : "−"}${Math.abs(t.adjustmentPct)}%`
    : "";
  return `
    <details class="how">
      <summary><span>Как мы посчитали норму</span><span class="chev">${icon("caret-down")}</span></summary>
      <div class="how-body">
        <div class="how-row"><span>Базовый обмен по формуле Миффлина–Сан Жеора</span><b>${formatNumber(t.bmr)} ккал</b></div>
        <div class="how-row"><span>С учётом активности ×${String(t.activityFactor).replace(".", ",")}</span><b>${formatNumber(t.tdee)} ккал</b></div>
        <div class="how-row"><span>Цель «${escapeHtml(goalLabel)}»${adj}</span><b>${formatNumber(t.kcal)} ккал</b></div>
        <p class="how-note">Белки: ${profile.goal === "lose" ? "1,8" : profile.goal === "gain" ? "1,7" : "1,5"} г на кг веса. Жиры: 27% калорий. Углеводы: остаток. Это ориентир, а не медицинская рекомендация.</p>
      </div>
    </details>`;
}

function profileMarkup() {
  const user = state.user ?? {};
  const profile = state.profile;
  const targets = state.targets;
  if (!profile || !targets) {
    return `<main class="screen profile-screen">${pageBrandHeaderMarkup("")}<h1 class="page-title">Профиль</h1><p class="page-sub">Заполните параметры, чтобы рассчитать вашу норму.</p><div class="info-card"><button class="primary-btn" type="button" data-action="edit-profile">${icon("pencil-simple")}<span>Заполнить параметры</span></button></div></main>`;
  }
  const fullName =
    [user.firstName, user.lastName].filter(Boolean).join(" ") ||
    "Пользователь GigaFlow";
  const handle = user.username ? `@${user.username}` : "Telegram";
  const goalLabel = GOAL_META[profile.goal]?.title ?? "—";
  const activityLabel = ACTIVITY_META[profile.activity]?.title ?? "—";
  const sexLabel = SEX_META[profile.sex]?.title ?? "—";
  const targetRow =
    profile.targetWeightKg !== undefined && profile.targetWeightKg !== null
      ? `<div class="param-row"><span>Целевой вес</span><b>${formatEditable(profile.targetWeightKg)} кг</b></div>`
      : "";
  return `
    <main class="screen profile-screen">
      ${pageBrandHeaderMarkup()}
      <h1 class="page-title">Профиль</h1>
      <p class="page-sub">Параметры, по которым GigaFlow считает вашу норму.</p>
      <div class="profile-user">
        <div class="profile-avatar" aria-hidden="true">${escapeHtml(initialOf(user.firstName))}</div>
        <div class="profile-user-text"><b>${escapeHtml(fullName)}</b><span>${escapeHtml(handle)}</span></div>
      </div>
      <div class="norm-card">
        <div class="norm-top">
          <div>
            <div class="norm-label">Дневная норма</div>
            <div class="norm-kcal"><b>${formatNumber(targets.kcal)}</b><span>ккал</span></div>
          </div>
          <button class="norm-edit" type="button" data-action="edit-profile" aria-label="Изменить параметры">${icon("pencil-simple")}</button>
        </div>
        <div class="norm-macros">
          <div class="norm-macro"><span><i class="macro-dot dot-protein"></i>Белки</span><b>${formatNumber(targets.proteinG)} <small>г</small></b></div>
          <div class="norm-macro"><span><i class="macro-dot dot-fat"></i>Жиры</span><b>${formatNumber(targets.fatG)} <small>г</small></b></div>
          <div class="norm-macro"><span><i class="macro-dot dot-carbs"></i>Углеводы</span><b>${formatNumber(targets.carbsG)} <small>г</small></b></div>
        </div>
      </div>
      <div class="info-card">
        <h2>Ваши параметры</h2>
        <div class="param-grid">
          <div class="param-tile"><span>Возраст</span><b>${formatNumber(profile.age)} <small>лет</small></b></div>
          <div class="param-tile"><span>Рост</span><b>${formatEditable(profile.heightCm)} <small>см</small></b></div>
          <div class="param-tile"><span>Вес</span><b>${formatEditable(profile.weightKg)} <small>кг</small></b></div>
        </div>
        <div class="param-rows">
          <div class="param-row"><span>Пол</span><b>${sexLabel}</b></div>
          <div class="param-row"><span>Цель</span><b>${goalLabel}</b></div>
          <div class="param-row"><span>Активность</span><b>${activityLabel}</b></div>
          ${targetRow}
        </div>
        ${profileBreakdown(targets, profile)}
      </div>
      <div class="info-card">
        <button class="secondary-btn" type="button" data-action="edit-profile">${icon("pencil-simple")}<span>Изменить параметры</span></button>
      </div>
      <div class="note-line">${icon("shield-check")}<span>Данные хранятся только на вашем сервере GigaFlow. Фото используются для распознавания и не сохраняются.</span></div>
      <div class="profile-footer">GigaFlow Питание. Расчёт по формуле Миффлина–Сан Жеора</div>
    </main>`;
}

/* -------------------------------------------------------------------------- */
/*                             Dialogs: shared parts                          */
/* -------------------------------------------------------------------------- */

const PHOTO_STAGES = [
  "Смотрю, что на тарелке…",
  "Оцениваю порции…",
  "Считаю калории и БЖУ…",
  "Почти готово…",
];

function sheetHeadMarkup(title, sub = "") {
  return `<div class="sheet-head"><h2 class="sheet-title" id="dialog-title">${escapeHtml(title)}</h2>${sub ? `<p class="sheet-sub">${escapeHtml(sub)}</p>` : ""}</div>`;
}

function mealChipsMarkup(context, selected) {
  return `<div class="meal-chips" role="group" aria-label="Приём пищи">${MEAL_TYPES.map(
    (type) =>
      `<button class="meal-chip" type="button" data-action="select-meal" data-context="${context}" data-meal="${type}" aria-pressed="${selected === type}">${MEAL_LABELS[type]}</button>`,
  ).join("")}</div>`;
}

function previewMacrosMarkup(
  prefix,
  totals = { protein: 0, fat: 0, carbs: 0 },
) {
  return `
    <div class="preview-macros">
      <div class="preview-macro"><span><i class="macro-dot dot-protein"></i>Белки</span><b id="${prefix}-protein">${formatMacro(totals.protein)}</b></div>
      <div class="preview-macro"><span><i class="macro-dot dot-fat"></i>Жиры</span><b id="${prefix}-fat">${formatMacro(totals.fat)}</b></div>
      <div class="preview-macro"><span><i class="macro-dot dot-carbs"></i>Углеводы</span><b id="${prefix}-carbs">${formatMacro(totals.carbs)}</b></div>
    </div>`;
}

function amountCardMarkup({
  prefix,
  grams,
  max = 1500,
  step = 10,
  presets = [],
}) {
  const safeMax = Math.max(
    Number(max) || 1500,
    Math.ceil(Number(grams) || 100),
    20,
  );
  const value = clamp(Number(grams) || 0, 0, 5000);
  return `
    <div class="amount-card">
      <div class="amount-head">
        <span class="field-label">Порция</span>
        <span class="amount-gram-total" data-grams-total="${prefix}">≈ ${formatMacro(value)} г</span>
      </div>
      <div class="amount-inputs">
        <button class="step-btn" type="button" data-action="grams-step" data-context="${prefix}" data-delta="${-step}" aria-label="Уменьшить порцию">${icon("minus")}</button>
        <div class="amount-input-wrap">
          <input id="${prefix}-grams-input" type="text" inputmode="decimal" maxlength="6" autocomplete="off" value="${escapeHtml(formatEditable(value))}" aria-label="Порция в граммах">
          <span>г</span>
        </div>
        <button class="step-btn" type="button" data-action="grams-step" data-context="${prefix}" data-delta="${step}" aria-label="Увеличить порцию">${icon("plus")}</button>
      </div>
      <input class="range" id="${prefix}-grams-range" type="range" min="10" max="${safeMax}" step="5" value="${clamp(value || 100, 10, safeMax)}" aria-label="Порция, ползунок">
      ${
        presets.length
          ? `<div class="preset-chips">${presets
              .map(
                (preset) =>
                  `<button class="preset-chip" type="button" data-action="grams-set" data-context="${prefix}" data-grams="${preset.grams}">${escapeHtml(preset.label)}</button>`,
              )
              .join("")}</div>`
          : ""
      }
    </div>`;
}

function showDialogError(id, message) {
  const el = document.getElementById(id);
  if (!el) return;
  const span = el.querySelector("span");
  if (span) span.textContent = message;
  else el.textContent = message;
  el.hidden = false;
}

function hideDialogError(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = true;
}

function stopPhotoTicker() {
  if (analysisTimer) {
    window.clearInterval(analysisTimer);
    analysisTimer = null;
  }
}

function startPhotoTicker() {
  stopPhotoTicker();
  let index = 0;
  analysisTimer = window.setInterval(() => {
    const el = dialogEl.querySelector("[data-analysis-status]");
    if (!el) {
      stopPhotoTicker();
      return;
    }
    index = (index + 1) % PHOTO_STAGES.length;
    el.textContent = PHOTO_STAGES[index];
  }, 2200);
}

function dialogKindMarkup(kind) {
  if (kind === "add") return addDialogMarkup();
  if (kind === "photo") return photoDialogMarkup();
  if (kind === "barcode") return barcodeDialogMarkup();
  if (kind === "manual") return manualDialogMarkup();
  if (kind === "entry") return entryDialogMarkup();
  return "";
}

function renderDialog() {
  const kind = state.dialog;
  if (!kind) {
    dialogEl.innerHTML = "";
    return;
  }
  dialogEl.innerHTML = `
    <div class="sheet-grip" aria-hidden="true"></div>
    <button class="sheet-close" type="button" data-action="dialog-close" aria-label="Закрыть">${icon("x")}</button>
    <div class="sheet-scroll">${dialogKindMarkup(kind)}</div>`;
  dialogEl.dataset.kind = kind;
  if (kind === "photo" && state.photo?.stage === "analyzing")
    startPhotoTicker();
  else stopPhotoTicker();
}

function openDialog(kind) {
  const wasOpen = dialogEl.open;
  if (kind !== "barcode") void stopScanner();
  state.dialog = kind;
  renderDialog();
  if (!wasOpen) {
    try {
      dialogEl.showModal();
    } catch {
      dialogEl.setAttribute("open", "");
    }
    document.body.classList.add("no-scroll");
  }
  const scroll = dialogEl.querySelector(".sheet-scroll");
  if (scroll) scroll.scrollTop = 0;
  modalFocus();
  if (kind === "barcode" && state.barcode?.stage === "scanning") {
    window.setTimeout(() => {
      if (state.dialog === "barcode" && state.barcode?.stage === "scanning")
        void startBarcodeScanner();
    }, 30);
  }
}

function closeDialog() {
  if (dialogEl.open) dialogEl.close();
  else handleDialogClosed();
}

function handleDialogClosed() {
  if (dialogEl.open) return;
  stopPhotoTicker();
  if (activeAbort) {
    try {
      activeAbort.abort();
    } catch {
      /* ignore */
    }
    activeAbort = null;
  }
  void stopScanner();
  state.dialog = null;
  state.photo = null;
  state.barcode = null;
  state.manual = null;
  state.entryEdit = null;
  dialogEl.innerHTML = "";
  delete dialogEl.dataset.kind;
  document.body.classList.remove("no-scroll");
  photoInput.value = "";
  barcodeFileInput.value = "";
}

function installDialogFallback() {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  let pressedOutside = false;
  const isOutside = (event) => {
    const rect = dialogEl.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };
  dialogEl.addEventListener("pointerdown", (event) => {
    pressedOutside = isOutside(event);
  });
  dialogEl.addEventListener("pointerup", (event) => {
    if (pressedOutside && isOutside(event)) closeDialog();
    pressedOutside = false;
  });
}

/* -------------------------------------------------------------------------- */
/*                              Add chooser dialog                            */
/* -------------------------------------------------------------------------- */

function addDialogMarkup() {
  return `
    ${sheetHeadMarkup("Что добавим?", "Выберите способ. Приём пищи потом можно поменять.")}
    <div class="add-options">
      <button class="add-option photo" type="button" data-action="add-photo" data-autofocus>
        <span class="tile-ic">${icon("camera")}</span>
        <span class="add-text"><b>Посчитать по фото</b><span>Сфотографировать блюдо или выбрать из галереи</span></span>
        ${icon("arrow-up-right")}
      </button>
      <button class="add-option" type="button" data-action="add-barcode">
        <span class="tile-ic cyan">${icon("barcode")}</span>
        <span class="add-text"><b>Штрихкод</b><span>Найти российский продукт по упаковке</span></span>
        ${icon("arrow-up-right")}
      </button>
      <button class="add-option" type="button" data-action="add-manual">
        <span class="tile-ic peach">${icon("pencil-simple")}</span>
        <span class="add-text"><b>Вручную</b><span>Ввести название и КБЖУ с упаковки</span></span>
        ${icon("arrow-up-right")}
      </button>
    </div>
    <p class="sheet-note">Приём пищи по умолчанию выберем по времени суток. Вы сможете его изменить.</p>`;
}

function openAddChooser(mealType) {
  state.addMeal = mealType || defaultMealType();
  state.photo = null;
  state.barcode = null;
  state.manual = null;
  state.entryEdit = null;
  openDialog("add");
}

/* -------------------------------------------------------------------------- */
/*                                Photo dialog                                */
/* -------------------------------------------------------------------------- */

function photoProblemMarkup(p, noFood) {
  const title = noFood ? "Кажется, на фото не еда" : "Не получилось распознать";
  const sub = noFood
    ? "Попробуйте снять тарелку целиком при хорошем свете."
    : "Можно попробовать ещё раз или внести блюдо вручную.";
  return `
    ${sheetHeadMarkup(title, sub)}
    <div class="photo-preview"><img src="${escapeHtml(p.previewUrl)}" alt="Фото блюда"></div>
    <p class="form-error" role="alert">${icon("warning-circle")}<span>${escapeHtml(p.error || "Не получилось распознать блюдо.")}</span></p>
    <div class="sheet-footer">
      ${
        noFood
          ? `<button class="primary-btn" type="button" data-action="pick-photo-again" data-autofocus>${icon("camera-rotate")}<span>Попробовать другое фото</span></button>
             <button class="secondary-btn" type="button" data-action="photo-to-manual">${icon("pencil-simple")}<span>Добавить вручную</span></button>`
          : `<button class="primary-btn" type="button" data-action="photo-retry" data-autofocus>${icon("arrow-clockwise")}<span>Попробовать снова</span></button>
             <button class="secondary-btn" type="button" data-action="pick-photo-again">${icon("camera-rotate")}<span>Другое фото</span></button>
             <button class="link-btn" type="button" data-action="photo-to-manual">${icon("pencil-simple")}Добавить вручную</button>`
      }
    </div>`;
}

function photoResultMarkup(p) {
  const r = p.result;
  const totals = scalePer100(r.per100, p.grams);
  const max = Math.max(1500, Math.ceil(p.grams / 100) * 100 + 200);
  const components =
    r.components?.length > 1
      ? `<div class="component-list" aria-label="Что видно на фото">${r.components
          .map(
            (c) =>
              `<span class="component-chip">${escapeHtml(c.name)} <small>${formatMacro(c.grams)} г</small></span>`,
          )
          .join("")}</div>`
      : "";
  return `
    ${sheetHeadMarkup("Проверьте, что получилось", "Поправьте название или граммы, если модель ошиблась.")}
    <div class="result-photo">
      <img src="${escapeHtml(p.previewUrl)}" alt="Фото блюда">
      <span class="result-photo-badge"><b>≈ <span id="photo-badge-kcal">${formatNumber(totals.kcal)}</span> ккал</b></span>
    </div>
    <div class="form-field dish-name-field">
      <label for="photo-name">Название блюда</label>
      <input class="text-input" id="photo-name" type="text" maxlength="100" autocomplete="off" value="${escapeHtml(r.dish)}">
    </div>
    <div class="confidence-row">
      <span class="confidence-dot confidence-${escapeHtml(r.confidence || "medium")}"></span>
      <span>${confidenceLabel(r.confidence)} оценка ИИ, проверьте порцию</span>
    </div>
    ${components}
    ${amountCardMarkup({
      prefix: "photo",
      grams: p.grams,
      max,
      step: 10,
      presets: [
        { label: "100 г", grams: 100 },
        { label: "200 г", grams: 200 },
        { label: "300 г", grams: 300 },
      ],
    })}
    <div class="preview-kcal"><b id="photo-kcal">${formatNumber(totals.kcal)}</b><span>ккал в порции</span></div>
    ${previewMacrosMarkup("photo", totals)}
    <div class="field-block">
      <span class="field-label">Приём пищи</span>
      ${mealChipsMarkup("photo", p.mealType)}
    </div>
    <p class="form-error" id="photo-error" role="alert" ${p.error ? "" : "hidden"}>${icon("warning-circle")}<span>${escapeHtml(p.error || "")}</span></p>
    <div class="sheet-footer">
      <button class="primary-btn" type="button" id="photo-add-btn" data-action="photo-add" data-autofocus>${icon("plus")}<span>Добавить в дневник</span></button>
      <div class="analysis-actions">
        <button class="link-btn" type="button" data-action="pick-photo-again">${icon("camera-rotate")}Другое фото</button>
        <button class="link-btn" type="button" data-action="dialog-close">Отмена</button>
      </div>
    </div>
    <p class="sheet-note">Оценка по фото приблизительная. Проверьте граммы перед добавлением.</p>`;
}

function photoDialogMarkup() {
  const p = state.photo;
  if (!p) return "";
  if (p.stage === "analyzing") {
    return `
      ${sheetHeadMarkup("Смотрю, что на тарелке", "GigaChat оценивает блюдо и порцию. Обычно это занимает 3–10 секунд.")}
      <div class="photo-preview analyzing">
        <img src="${escapeHtml(p.previewUrl)}" alt="Фото блюда">
        <span class="scan-line" aria-hidden="true"></span>
        <div class="analysis-overlay" role="status"><span class="spinner" aria-hidden="true"></span><span data-analysis-status>${PHOTO_STAGES[0]}</span></div>
      </div>
      <div class="analysis-note">${icon("shield-check")}<span>Фото не сохраняется — используется только для расчёта. Оценка порции приблизительная.</span></div>
      <div class="analysis-actions"><button class="link-btn" type="button" data-action="dialog-close">Отменить</button></div>`;
  }
  if (p.stage === "nofood") return photoProblemMarkup(p, true);
  if (p.stage === "error") return photoProblemMarkup(p, false);
  return photoResultMarkup(p);
}

function pickPhoto(mealType) {
  state.addMeal = mealType || defaultMealType();
  if (dialogEl.open) closeDialog();
  photoInput.value = "";
  photoInput.click();
}

async function handlePhotoFile(file) {
  if (!file) return;
  let compressed;
  try {
    compressed = await compressImage(file);
  } catch (error) {
    showToast(
      error?.message ?? "Не получилось открыть фото. Попробуйте другой снимок.",
      "error",
    );
    haptic("error");
    return;
  }
  const meal = state.addMeal || defaultMealType();
  state.photo = {
    stage: "analyzing",
    previewUrl: compressed.dataUrl,
    result: null,
    grams: 100,
    mealType: meal,
    error: "",
    busy: false,
  };
  openDialog("photo");
  await requestPhotoRecognition();
}

async function requestPhotoRecognition() {
  const p = state.photo;
  if (!p) return;
  stopPhotoTicker();
  p.stage = "analyzing";
  p.error = "";
  p.busy = false;
  renderDialog();
  const aborter = new AbortController();
  activeAbort = aborter;
  try {
    const result = await api("/recognize", {
      method: "POST",
      body: { image: p.previewUrl },
      signal: aborter.signal,
    });
    if (state.photo !== p || state.dialog !== "photo") return;
    p.result = result;
    p.grams = Math.max(1, Math.round(Number(result.grams) || 100));
    p.stage = "result";
    p.error = "";
    if (!p.mealType) p.mealType = state.addMeal || defaultMealType();
    renderDialog();
    modalFocus();
    haptic("success");
  } catch (error) {
    if (error?.name === "AbortError") return;
    if (state.photo !== p || state.dialog !== "photo") return;
    p.error =
      error?.message ?? "Не получилось распознать блюдо. Попробуйте ещё раз.";
    p.stage = error?.code === "NO_FOOD" ? "nofood" : "error";
    renderDialog();
    haptic("error");
  } finally {
    if (activeAbort === aborter) activeAbort = null;
  }
}

function photoCurrentGrams() {
  return Number(state.photo?.grams) || 0;
}

function updatePhotoAmounts() {
  const p = state.photo;
  if (!p?.result) return;
  const totals = scalePer100(p.result.per100, p.grams);
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("photo-kcal", formatNumber(totals.kcal));
  set("photo-badge-kcal", formatNumber(totals.kcal));
  set("photo-protein", formatMacro(totals.protein));
  set("photo-fat", formatMacro(totals.fat));
  set("photo-carbs", formatMacro(totals.carbs));
}

async function addPhotoEntry() {
  const p = state.photo;
  if (!p?.result || p.busy) return;
  const name = String(p.result.dish ?? "").trim();
  const grams = Number(p.grams);
  if (!name) {
    showDialogError("photo-error", "Укажите название блюда.");
    haptic("error");
    return;
  }
  if (!Number.isFinite(grams) || grams < 1 || grams > 5000) {
    showDialogError("photo-error", "Укажите порцию от 1 до 5000 г.");
    haptic("error");
    return;
  }
  p.error = "";
  hideDialogError("photo-error");
  p.busy = true;
  const button = document.getElementById("photo-add-btn");
  setButtonBusy(button, true, "Добавляю…");
  try {
    const totals = scalePer100(p.result.per100, grams);
    const body = {
      date: state.selectedDate,
      type: p.mealType,
      name: name.slice(0, 160),
      grams: Math.round(grams * 10) / 10,
      per100: p.result.per100,
      source: "photo",
      emoji: p.result.emoji,
      components: p.result.components,
    };
    const res = await api("/diary/entries", { method: "POST", body });
    handleEntryAdded(res, `Добавлено: ${formatNumber(totals.kcal)} ккал`);
  } catch (error) {
    if (state.photo !== p) return;
    p.busy = false;
    if (button) setButtonBusy(button, false);
    p.error =
      error?.message ?? "Не получилось добавить блюдо. Попробуйте ещё раз.";
    showDialogError("photo-error", p.error);
    haptic("error");
  }
}

function photoPickAgain() {
  const meal = state.photo?.mealType ?? state.addMeal;
  pickPhoto(meal);
}

function photoToManual() {
  const p = state.photo;
  const meal = p?.mealType ?? state.addMeal;
  let prefill = null;
  if (p?.result) {
    prefill = {
      name: p.result.dish,
      kcal: String(p.result.per100.kcal),
      protein: String(p.result.per100.protein),
      fat: String(p.result.per100.fat),
      carbs: String(p.result.per100.carbs),
      grams: String(Math.round(p.grams)),
    };
  }
  openManualFlow(prefill, meal);
}

/* -------------------------------------------------------------------------- */
/*                              Barcode dialog                                */
/* -------------------------------------------------------------------------- */

function newBarcodeForm() {
  return {
    name: "",
    brand: "",
    kcal: "",
    protein: "",
    fat: "",
    carbs: "",
    grams: "100",
  };
}

function newBarcodeState(mealType) {
  return {
    stage: "scanning",
    code: "",
    manualCode: "",
    product: null,
    error: "",
    cameraError: "",
    mealType: mealType || defaultMealType(),
    grams: 100,
    form: newBarcodeForm(),
    save: true,
    busy: false,
  };
}

function productCardMarkup(product, code) {
  const name = product?.name || "Продукт";
  const brand = product?.brand || "";
  const per100 = product?.per100;
  const meta = per100
    ? `На 100 г: ${formatNumber(per100.kcal)} ккал, Б ${formatMacro(per100.protein)}, Ж ${formatMacro(per100.fat)}, У ${formatMacro(per100.carbs)}`
    : "КБЖУ пока нет в базе";
  const sourceLabel =
    product?.source === "openfoodfacts"
      ? "Open Food Facts"
      : product?.source === "national-catalog"
        ? "Национальный каталог"
        : product?.source === "metro"
          ? "METRO"
          : product?.source === "shared"
            ? "Общий каталог"
            : product?.source === "barcode-list"
              ? "barcode-list.ru"
              : product?.source === "custom"
                ? "Ваш сохранённый продукт"
                : "";
  const thumb = product?.imageUrl
    ? `<img src="${escapeHtml(product.imageUrl)}" alt="" referrerpolicy="no-referrer">`
    : icon("bowl-food");
  return `
    <div class="product-card">
      <div class="product-thumb">${thumb}</div>
      <div class="product-info">
        ${brand ? `<div class="product-brand">${escapeHtml(brand)}</div>` : ""}
        <div class="product-name">${escapeHtml(name)}</div>
        <div class="product-meta">${escapeHtml(meta)}</div>
        <div class="barcode-value">${icon("barcode")}${escapeHtml(code)}</div>
        ${sourceLabel ? `<div class="source-badge">${icon("shield-check")}${escapeHtml(sourceLabel)}</div>` : ""}
      </div>
    </div>`;
}

function barcodeScanningMarkup(b) {
  return `
    ${sheetHeadMarkup("Штрихкод", "Наведите камеру на штрихкод российского продукта.")}
    <div class="scanner-wrap${b.cameraError ? " camera-off" : ""}">
      <div id="barcode-reader" class="scanner-video"></div>
      <div class="scanner-overlay" aria-hidden="true">
        <div class="scan-frame"><i></i><i></i><i></i><i></i><span class="scanner-line"></span></div>
      </div>
      <div class="scanner-caption"><span id="scanner-status">${b.cameraError ? "" : "Включаю камеру…"}</span></div>
      <div class="scanner-fallback" role="status" ${b.cameraError ? "" : "hidden"}>
        ${icon("camera-slash")}<span data-camera-error>${escapeHtml(b.cameraError || "")}</span>
      </div>
    </div>
    <div class="code-entry">
      <form id="barcode-code-form" novalidate>
        <label class="field-label" for="barcode-code-input">Или введите цифры вручную</label>
        <div class="code-entry-row">
          <input class="text-input numeric" id="barcode-code-input" name="code" type="text" inputmode="numeric" maxlength="14" autocomplete="off" spellcheck="false" placeholder="4607004893568" value="${escapeHtml(b.manualCode || "")}" aria-label="Цифры штрихкода">
          <button class="primary-btn" type="submit">Найти</button>
        </div>
      </form>
    </div>
    <p class="form-error" id="barcode-error" role="alert" ${b.error ? "" : "hidden"}>${icon("warning-circle")}<span>${escapeHtml(b.error || "")}</span></p>
    <div class="scanner-links">
      <label class="link-btn" for="barcode-file-input">${icon("image")}Загрузить фото штрихкода</label>
      <button class="link-btn" type="button" data-action="barcode-retry-camera">${icon("camera-rotate")}Перезапустить камеру</button>
    </div>
    <p class="sheet-note">Подойдут EAN-13, EAN-8, UPC и Code 128. Если камера недоступна, введите цифры или загрузите фото упаковки.</p>`;
}

function barcodeDialogMarkup() {
  const b = state.barcode;
  if (!b) return "";
  if (b.stage === "scanning") return barcodeScanningMarkup(b);
  if (b.stage === "looking") {
    return `
      ${sheetHeadMarkup("Ищу продукт", `Штрихкод ${b.code}. Обычно поиск занимает 1–3 секунды.`)}
      <div class="looking-panel" role="status">
        <span class="spinner dark" aria-hidden="true"></span>
        <b>Смотрим в базу продуктов…</b>
        <span>Open Food Facts, Национальный каталог, METRO и barcode-list.ru</span>
      </div>
      <div class="analysis-actions"><button class="link-btn" type="button" data-action="dialog-close">Отменить</button></div>`;
  }
  if (b.stage === "error") {
    return `
      ${sheetHeadMarkup("Не получилось найти", "Проверьте соединение и попробуйте ещё раз.")}
      <div class="barcode-value">${icon("barcode")}${escapeHtml(b.code)}</div>
      <p class="form-error" role="alert">${icon("warning-circle")}<span>${escapeHtml(b.error || "Поиск не удался.")}</span></p>
      <div class="sheet-footer">
        <button class="primary-btn" type="button" data-action="barcode-retry-lookup" data-autofocus>${icon("arrow-clockwise")}<span>Повторить поиск</span></button>
        <button class="secondary-btn" type="button" data-action="barcode-rescan">${icon("barcode")}<span>Сканировать другой</span></button>
      </div>`;
  }
  if (b.stage === "found") {
    const product = b.product;
    const totals = scalePer100(product.per100, b.grams);
    const presets = [{ label: "100 г", grams: 100 }];
    if (product.servingGrams && Math.abs(product.servingGrams - 100) > 1) {
      presets.push({
        label: `${product.servingGrams} г`,
        grams: product.servingGrams,
      });
    }
    const max = Math.max(
      1000,
      Math.ceil(b.grams / 100) * 100 + 200,
      Math.ceil(((product.servingGrams || 100) * 2) / 100) * 100,
    );
    return `
      ${sheetHeadMarkup("Продукт найден", "Проверьте порцию и приём пищи — потом добавим в дневник.")}
      ${productCardMarkup(product, b.code)}
      ${amountCardMarkup({ prefix: "bc", grams: b.grams, max, step: 10, presets })}
      <div class="preview-kcal"><b id="bc-kcal">${formatNumber(totals.kcal)}</b><span>ккал в порции</span></div>
      ${previewMacrosMarkup("bc", totals)}
      <div class="field-block">
        <span class="field-label">Приём пищи</span>
        ${mealChipsMarkup("barcode", b.mealType)}
      </div>
      <p class="form-error" id="barcode-error" role="alert" ${b.error ? "" : "hidden"}>${icon("warning-circle")}<span>${escapeHtml(b.error || "")}</span></p>
      <div class="sheet-footer">
        <button class="primary-btn" type="button" id="barcode-add-btn" data-action="barcode-add" data-autofocus>${icon("plus")}<span>Добавить в дневник</span></button>
        <div class="analysis-actions">
          <button class="link-btn" type="button" data-action="barcode-rescan">${icon("barcode")}Другой штрихкод</button>
          <button class="link-btn" type="button" data-action="dialog-close">Отмена</button>
        </div>
      </div>
      <p class="sheet-note">КБЖУ из базы может отличаться от вашей партии. Сверьтесь с упаковкой.</p>`;
  }
  // needs / notfound — форма с КБЖУ вручную
  const notFound = b.stage === "notfound";
  const title = notFound ? "Продукт не найден" : "Осталось вписать КБЖУ";
  const sub = notFound
    ? "Не нашли в открытых базах и каталогах магазинов. Впишите данные с упаковки — запомним товар для всех."
    : "Название мы нашли, а калорийность и БЖУ — нет. Впишите их с упаковки.";
  const form = b.form;
  const totals = barcodeFormTotals(b);
  return `
    ${sheetHeadMarkup(title, sub)}
    ${b.product?.found ? productCardMarkup({ ...b.product, per100: null }, b.code) : `<div class="barcode-value">${icon("barcode")}${escapeHtml(b.code)}</div>`}
    <form id="barcode-manual-form" novalidate>
      <div class="form-field">
        <label for="bc-name">Название продукта</label>
        <input class="text-input" id="bc-name" type="text" maxlength="160" autocomplete="off" data-bc-field="name" value="${escapeHtml(form.name)}">
      </div>
      <div class="form-field">
        <label for="bc-brand">Бренд <span class="field-optional">необязательно</span></label>
        <input class="text-input" id="bc-brand" type="text" maxlength="100" autocomplete="off" data-bc-field="brand" value="${escapeHtml(form.brand)}">
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label for="bc-kcal-input">Калории на 100 г</label>
          <input class="text-input numeric" id="bc-kcal-input" type="text" inputmode="decimal" maxlength="6" autocomplete="off" placeholder="ккал" data-bc-field="kcal" value="${escapeHtml(form.kcal)}">
        </div>
        <div class="form-field">
          <label for="bc-form-grams">Порция, г</label>
          <input class="text-input numeric" id="bc-form-grams" type="text" inputmode="decimal" maxlength="6" autocomplete="off" placeholder="100" data-bc-field="grams" value="${escapeHtml(form.grams)}">
        </div>
        <div class="form-field">
          <label for="bc-protein-input">Белки, г</label>
          <input class="text-input numeric" id="bc-protein-input" type="text" inputmode="decimal" maxlength="5" autocomplete="off" placeholder="0" data-bc-field="protein" value="${escapeHtml(form.protein)}">
        </div>
        <div class="form-field">
          <label for="bc-fat-input">Жиры, г</label>
          <input class="text-input numeric" id="bc-fat-input" type="text" inputmode="decimal" maxlength="5" autocomplete="off" placeholder="0" data-bc-field="fat" value="${escapeHtml(form.fat)}">
        </div>
        <div class="form-field">
          <label for="bc-carbs-input">Углеводы, г</label>
          <input class="text-input numeric" id="bc-carbs-input" type="text" inputmode="decimal" maxlength="5" autocomplete="off" placeholder="0" data-bc-field="carbs" value="${escapeHtml(form.carbs)}">
        </div>
      </div>
      <div class="field-block">
        <span class="field-label">Приём пищи</span>
        ${mealChipsMarkup("barcode", b.mealType)}
      </div>
      <label class="checkbox-row">
        <input type="checkbox" id="bc-save" ${b.save ? "checked" : ""}>
        <span>Запомнить продукт<small>Штрихкод ${escapeHtml(b.code)} в следующий раз сразу покажет это КБЖУ.</small></span>
      </label>
      <div class="preview-kcal"><b id="bcform-kcal">${formatNumber(totals.kcal)}</b><span>ккал в порции</span></div>
      ${previewMacrosMarkup("bcform", totals)}
      <p class="form-error" id="barcode-error" role="alert" ${b.error ? "" : "hidden"}>${icon("warning-circle")}<span>${escapeHtml(b.error || "")}</span></p>
      <div class="sheet-footer">
        <button class="primary-btn" type="submit" id="barcode-manual-add-btn">${icon("plus")}<span>Добавить в дневник</span></button>
      </div>
    </form>
    <p class="sheet-note">Значения с упаковки — на 100 г. Калорийность обязательна, БЖУ можно оставить пустыми.</p>`;
}

function openBarcodeFlow(mealType, code = "") {
  state.addMeal = mealType || defaultMealType();
  state.photo = null;
  state.manual = null;
  state.entryEdit = null;
  state.barcode = newBarcodeState(mealType || state.addMeal);
  state.barcode.manualCode = code || "";
  openDialog("barcode");
  if (code) void lookupBarcode(code);
}

function markScannerFailed(message) {
  const wrap = dialogEl.querySelector(".scanner-wrap");
  if (!wrap) return;
  wrap.classList.add("camera-off");
  const fallback = wrap.querySelector(".scanner-fallback");
  if (fallback) {
    fallback.hidden = false;
    const text = fallback.querySelector("[data-camera-error]");
    if (text) text.textContent = message;
  }
  const caption = wrap.querySelector("#scanner-status");
  if (caption) caption.textContent = "";
}

async function startBarcodeScanner() {
  const b = state.barcode;
  if (!b || b.stage !== "scanning" || state.dialog !== "barcode") return;
  if (!dialogEl.querySelector("#barcode-reader")) return;
  b.cameraError = "";
  const caption = dialogEl.querySelector("#scanner-status");
  if (caption) caption.textContent = "Включаю камеру…";
  try {
    await startScanner("barcode-reader", (code) => {
      void handleBarcodeDetected(code);
    });
    if (
      state.barcode !== b ||
      b.stage !== "scanning" ||
      state.dialog !== "barcode"
    ) {
      void stopScanner();
      return;
    }
    const status = dialogEl.querySelector("#scanner-status");
    if (status) status.textContent = "Наведите камеру на штрихкод";
  } catch (error) {
    if (
      state.barcode !== b ||
      b.stage !== "scanning" ||
      state.dialog !== "barcode"
    )
      return;
    const message = friendlyCameraError(error);
    b.cameraError = message;
    markScannerFailed(message);
  }
}

async function handleBarcodeDetected(raw) {
  const b = state.barcode;
  if (!b || b.stage !== "scanning" || state.dialog !== "barcode") return;
  const code = String(raw ?? "").replace(/\D/g, "");
  if (code.length < 8 || code.length > 14) return;
  b.manualCode = code;
  haptic("success");
  await stopScanner();
  await lookupBarcode(code);
}

async function lookupBarcode(rawCode) {
  const b = state.barcode;
  if (!b) return;
  const code = String(rawCode ?? "").replace(/\D/g, "");
  if (!/^\d{8,14}$/.test(code)) {
    b.error = "Штрихкод должен содержать от 8 до 14 цифр.";
    showDialogError("barcode-error", b.error);
    haptic("error");
    return;
  }
  await stopScanner();
  b.code = code;
  b.manualCode = code;
  b.error = "";
  b.cameraError = "";
  b.product = null;
  b.busy = false;
  b.stage = "looking";
  renderDialog();
  const aborter = new AbortController();
  activeAbort = aborter;
  try {
    const product = await api(`/products/barcode/${encodeURIComponent(code)}`, {
      signal: aborter.signal,
    });
    if (state.barcode !== b || state.dialog !== "barcode") return;
    b.product = product;
    b.grams = 100;
    if (product?.found && product.hasNutrition && product.per100) {
      b.stage = "found";
      b.error = "";
    } else {
      b.stage = product?.found ? "needs" : "notfound";
      b.form = newBarcodeForm();
      if (product?.name) b.form.name = product.name;
      if (product?.brand) b.form.brand = product.brand;
      b.save = true;
      b.error = "";
    }
    renderDialog();
    modalFocus();
    haptic(product?.found ? "success" : "warning");
  } catch (error) {
    if (error?.name === "AbortError") return;
    if (state.barcode !== b || state.dialog !== "barcode") return;
    b.error =
      error?.message ?? "Не получилось выполнить поиск. Попробуйте ещё раз.";
    b.stage = "error";
    renderDialog();
    haptic("error");
  } finally {
    if (activeAbort === aborter) activeAbort = null;
  }
}

function rescanBarcode() {
  const meal = state.barcode?.mealType ?? state.addMeal ?? defaultMealType();
  void stopScanner();
  state.barcode = newBarcodeState(meal);
  renderDialog();
  window.setTimeout(() => {
    if (state.dialog === "barcode" && state.barcode?.stage === "scanning")
      void startBarcodeScanner();
  }, 30);
}

function restartBarcodeCamera() {
  const b = state.barcode;
  if (!b) return;
  b.cameraError = "";
  b.error = "";
  b.stage = "scanning";
  renderDialog();
  window.setTimeout(() => {
    if (state.dialog === "barcode" && state.barcode?.stage === "scanning")
      void startBarcodeScanner();
  }, 30);
}

function barcodeRetryLookup() {
  const b = state.barcode;
  if (b?.code) void lookupBarcode(b.code);
  else rescanBarcode();
}

function barcodeCurrentGrams() {
  return Number(state.barcode?.grams) || 0;
}

function updateBarcodeFoundAmounts() {
  const b = state.barcode;
  if (!b?.product?.per100) return;
  const totals = scalePer100(b.product.per100, b.grams);
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("bc-kcal", formatNumber(totals.kcal));
  set("bc-protein", formatMacro(totals.protein));
  set("bc-fat", formatMacro(totals.fat));
  set("bc-carbs", formatMacro(totals.carbs));
}

async function addFoundBarcode() {
  const b = state.barcode;
  if (!b?.product?.per100 || b.busy) return;
  const grams = Number(b.grams);
  if (!Number.isFinite(grams) || grams < 1 || grams > 5000) {
    b.error = "Укажите порцию от 1 до 5000 г.";
    showDialogError("barcode-error", b.error);
    haptic("error");
    return;
  }
  b.error = "";
  hideDialogError("barcode-error");
  b.busy = true;
  const button = document.getElementById("barcode-add-btn");
  setButtonBusy(button, true, "Добавляю…");
  try {
    const product = b.product;
    const totals = scalePer100(product.per100, grams);
    const body = {
      date: state.selectedDate,
      type: b.mealType,
      name: product.name,
      grams: Math.round(grams * 10) / 10,
      per100: product.per100,
      source: "barcode",
      barcode: b.code,
    };
    if (product.brand) body.brand = product.brand;
    const res = await api("/diary/entries", { method: "POST", body });
    handleEntryAdded(res, `Добавлено: ${formatNumber(totals.kcal)} ккал`);
  } catch (error) {
    if (state.barcode !== b) return;
    b.busy = false;
    if (button) setButtonBusy(button, false);
    b.error =
      error?.message ?? "Не получилось добавить продукт. Попробуйте ещё раз.";
    showDialogError("barcode-error", b.error);
    haptic("error");
  }
}

async function handleBarcodeImageFile(file) {
  if (!file) return;
  const b = state.barcode;
  if (!b || b.stage !== "scanning" || state.dialog !== "barcode") return;
  await stopScanner();
  const caption = dialogEl.querySelector("#scanner-status");
  if (caption) caption.textContent = "Распознаю штрихкод на фото…";
  hideDialogError("barcode-error");
  try {
    const code = await scanBarcodeFromImage(file);
    if (!code) {
      throw new Error(
        "Не получилось разобрать штрихкод на фото. Снимите упаковку крупнее и ровнее или введите цифры вручную.",
      );
    }
    if (state.barcode !== b || state.dialog !== "barcode") return;
    await handleBarcodeDetected(code);
  } catch (error) {
    if (state.barcode !== b || state.dialog !== "barcode") return;
    b.error = error?.message ?? "Не получилось распознать штрихкод на фото.";
    showDialogError("barcode-error", b.error);
    const status = dialogEl.querySelector("#scanner-status");
    if (status)
      status.textContent =
        "Камера остановлена — нажмите «Перезапустить камеру»";
    haptic("error");
  }
}

/* -------------------------------------------------------------------------- */
/*                            Manual entry dialog                             */
/* -------------------------------------------------------------------------- */

const round1 = (value) =>
  Math.round((Number(value) + Number.EPSILON) * 10) / 10;

function draftPer100(fields) {
  const kcal = parseDecimal(fields.kcal);
  if (!Number.isFinite(kcal) || kcal < 0)
    return { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  const macro = (value) => {
    const raw = String(value ?? "").trim();
    if (raw === "") return 0;
    const n = parseDecimal(raw);
    return Number.isFinite(n) && n >= 0 ? Math.min(100, n) : 0;
  };
  return {
    kcal: round1(Math.min(1000, kcal)),
    protein: macro(fields.protein),
    fat: macro(fields.fat),
    carbs: macro(fields.carbs),
  };
}

/** Строгая проверка формы КБЖУ. Возвращает ошибку и поле, которое нужно подсветить. */
function parseNutritionDraft(fields) {
  const name = String(fields.name ?? "").trim();
  if (!name)
    return {
      ok: false,
      error: "Укажите название блюда или продукта.",
      field: "name",
    };
  if (name.length > 160)
    return {
      ok: false,
      error: "Название получилось слишком длинным.",
      field: "name",
    };

  const kcal = parseDecimal(fields.kcal);
  if (!Number.isFinite(kcal) || kcal < 0 || kcal > 1000) {
    return {
      ok: false,
      error: "Укажите калорийность на 100 г — от 0 до 1000.",
      field: "kcal",
    };
  }
  const macro = (value, label, field) => {
    const raw = String(value ?? "").trim();
    if (raw === "") return { ok: true, value: 0 };
    const n = parseDecimal(raw);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      return { ok: false, error: `${label} на 100 г — от 0 до 100.`, field };
    }
    return { ok: true, value: round1(n) };
  };
  const protein = macro(fields.protein, "Белки", "protein");
  if (!protein.ok) return protein;
  const fat = macro(fields.fat, "Жиры", "fat");
  if (!fat.ok) return fat;
  const carbs = macro(fields.carbs, "Углеводы", "carbs");
  if (!carbs.ok) return carbs;

  const grams = parseDecimal(fields.grams);
  if (!Number.isFinite(grams) || grams < 1 || grams > 5000) {
    return {
      ok: false,
      error: "Укажите порцию от 1 до 5000 г.",
      field: "grams",
    };
  }
  return {
    ok: true,
    value: {
      name,
      per100: {
        kcal: round1(kcal),
        protein: protein.value,
        fat: fat.value,
        carbs: carbs.value,
      },
      grams: round1(grams),
    },
  };
}

function manualPreviewTotals(m) {
  const grams = parseDecimal(m.grams);
  if (!Number.isFinite(grams) || grams <= 0)
    return { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  return scalePer100(draftPer100(m), grams);
}

function normalizeFoodName(value) {
  return String(value ?? "")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function editDistance(left, right) {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function foodNameSimilarity(query, name) {
  const q = normalizeFoodName(query);
  const n = normalizeFoodName(name);
  if (!q || !n) return 0;
  if (q === n) return 1;
  if (q.length < 2) return 0;
  if (n.startsWith(q)) return 0.93;
  if (n.includes(q)) return 0.82;
  if (q.startsWith(n)) return 0.78;
  return Math.max(0, 1 - editDistance(q, n) / Math.max(q.length, n.length));
}

function manualFoodMatches(query) {
  const q = normalizeFoodName(query);
  if (q.length < 2) return [];
  const seen = new Set();
  const catalog = [
    ...state.savedFoods.map((food) => ({ food, saved: true })),
    ...state.commonFoods.map((food) => ({ food, saved: false })),
  ];
  return catalog
    .map(({ food, saved }) => ({
      food,
      saved,
      score: foodNameSimilarity(q, food.name),
    }))
    .filter((item) => item.score >= 0.55)
    .sort(
      (a, b) =>
        Number(b.saved) - Number(a.saved) ||
        b.score - a.score ||
        a.food.name.localeCompare(b.food.name, "ru"),
    )
    .filter((item) => {
      const key = normalizeFoodName(item.food.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}

function manualSuggestionsMarkup(m) {
  if (!m.showSuggestions) return "";
  const matches = manualFoodMatches(m.name);
  if (!matches.length) return "";
  return `<div class="name-suggestions" role="group" aria-label="Похожие блюда">${matches
    .map(
      ({ food, saved }) => `
      <button class="name-suggestion" type="button" data-action="manual-quick" data-id="${escapeHtml(food.id)}">
        <span class="name-suggestion-main"><b>${escapeHtml(food.name)}</b><small>${saved ? "В моих блюдах" : "Частый продукт"}</small></span>
        <span class="name-suggestion-kcal">${formatNumber(food.per100.kcal)}<small> ккал</small></span>
      </button>`,
    )
    .join("")}</div>`;
}

function manualSaveCopy(name) {
  const existing = state.savedFoods.find(
    (food) => normalizeFoodName(food.name) === normalizeFoodName(name) && name,
  );
  if (existing)
    return `Обновить «${escapeHtml(existing.name)}» в моих блюдах<small>Если КБЖУ изменились, сохраню новые значения.</small>`;
  return "Сохранить в мои блюда<small>Появится в подсказках и в разделе «Мои и частые».</small>";
}

function manualQuickPickMarkup(food) {
  return `<button class="quick-pick" type="button" data-action="manual-quick" data-id="${escapeHtml(food.id)}" aria-label="${escapeHtml(`${food.name}, ${formatNumber(food.per100.kcal)} ккал на 100 г`)}">
    <span class="quick-pick-name">${escapeHtml(food.name)}</span>
    <small>${formatNumber(food.per100.kcal)} ккал</small>
  </button>`;
}

function manualLibraryMarkup() {
  const saved = state.savedFoods.slice(0, 8);
  const common = state.commonFoods.slice(0, 8);
  const group = (title, foodList) =>
    foodList.length
      ? `<section class="food-pick-group" aria-label="${title}"><span class="quick-picks-label">${title}</span><div class="quick-picks">${foodList.map(manualQuickPickMarkup).join("")}</div></section>`
      : "";
  return `
    <div class="manual-library">
      ${
        saved.length
          ? group("Мои блюда", saved)
          : `<p class="food-library-empty">Здесь появятся ваши блюда. Сохраните первое — и его КБЖУ можно будет подставить в один тап.</p>`
      }
      ${group("Частые продукты", common)}
    </div>`;
}

function manualDialogMarkup() {
  const m = state.manual;
  if (!m) return "";
  const totals = manualPreviewTotals(m);
  const library = m.tab === "library";
  return `
    ${sheetHeadMarkup("Добавить вручную", "Впишите своё блюдо или выберите из сохранённых. Порцию можно изменить.")}
    <div class="manual-tabs" role="group" aria-label="Откуда взять блюдо">
      <button class="manual-tab" type="button" aria-pressed="${!library}" data-action="manual-tab" data-tab="own">Своё блюдо</button>
      <button class="manual-tab" type="button" aria-pressed="${library}" data-action="manual-tab" data-tab="library">Мои и частые${state.savedFoods.length ? `<span class="manual-tab-count">${state.savedFoods.length}</span>` : ""}</button>
    </div>
    ${
      library
        ? manualLibraryMarkup()
        : `
    <form id="manual-form" novalidate>
      <div class="form-field">
        <label for="manual-name">Название блюда</label>
        <input class="text-input" id="manual-name" type="text" maxlength="160" autocomplete="off" placeholder="Например, гречка с курицей" data-manual-field="name" value="${escapeHtml(m.name)}">
        <div id="manual-suggestions" aria-live="polite">${manualSuggestionsMarkup(m)}</div>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label for="manual-kcal">Калории на 100 г</label>
          <input class="text-input numeric" id="manual-kcal" type="text" inputmode="decimal" maxlength="6" autocomplete="off" placeholder="ккал" data-manual-field="kcal" value="${escapeHtml(m.kcal)}">
        </div>
        <div class="form-field">
          <label for="manual-grams">Порция, г</label>
          <input class="text-input numeric" id="manual-grams" type="text" inputmode="decimal" maxlength="6" autocomplete="off" placeholder="100" data-manual-field="grams" value="${escapeHtml(m.grams)}">
        </div>
        <div class="form-field">
          <label for="manual-protein-in">Белки, г</label>
          <input class="text-input numeric" id="manual-protein-in" type="text" inputmode="decimal" maxlength="5" autocomplete="off" placeholder="0" data-manual-field="protein" value="${escapeHtml(m.protein)}">
        </div>
        <div class="form-field">
          <label for="manual-fat-in">Жиры, г</label>
          <input class="text-input numeric" id="manual-fat-in" type="text" inputmode="decimal" maxlength="5" autocomplete="off" placeholder="0" data-manual-field="fat" value="${escapeHtml(m.fat)}">
        </div>
        <div class="form-field">
          <label for="manual-carbs-in">Углеводы, г</label>
          <input class="text-input numeric" id="manual-carbs-in" type="text" inputmode="decimal" maxlength="5" autocomplete="off" placeholder="0" data-manual-field="carbs" value="${escapeHtml(m.carbs)}">
        </div>
      </div>
      <p class="form-hint">Калорийность обязательна. Белки, жиры и углеводы можно оставить пустыми — посчитаем только калории.</p>
      <div class="field-block">
        <span class="field-label">Приём пищи</span>
        ${mealChipsMarkup("manual", m.mealType)}
      </div>
      <label class="checkbox-row manual-save-row" for="manual-save-dish">
        <input type="checkbox" id="manual-save-dish" ${m.saveDish ? "checked" : ""}>
        <span id="manual-save-copy">${manualSaveCopy(m.name)}</span>
      </label>
      <div class="preview-kcal"><b id="manual-kcal-total">${formatNumber(totals.kcal)}</b><span>ккал в порции</span></div>
      ${previewMacrosMarkup("manual-preview", totals)}
      <p class="form-error" id="manual-error" role="alert" ${m.error ? "" : "hidden"}>${icon("warning-circle")}<span>${escapeHtml(m.error || "")}</span></p>
      <div class="sheet-footer">
        <button class="primary-btn" type="submit" id="manual-submit">${icon("plus")}<span>Добавить в дневник</span></button>
      </div>
    </form>`
    }
    <p class="sheet-note">${library ? "Значения можно поправить после выбора." : "После добавления запись можно изменить или удалить."}</p>`;
}

function openManualFlow(prefill = null, mealType = null) {
  void stopScanner();
  stopPhotoTicker();
  if (activeAbort) {
    try {
      activeAbort.abort();
    } catch {
      /* ignore */
    }
    activeAbort = null;
  }
  state.addMeal = mealType || state.addMeal || defaultMealType();
  const manual = {
    mealType: state.addMeal,
    tab: "own",
    saveDish: true,
    showSuggestions: false,
    name: "",
    brand: "",
    grams: "100",
    kcal: "",
    protein: "",
    fat: "",
    carbs: "",
    error: "",
    busy: false,
  };
  if (prefill) {
    for (const key of [
      "name",
      "brand",
      "grams",
      "kcal",
      "protein",
      "fat",
      "carbs",
    ]) {
      if (prefill[key] !== undefined && prefill[key] !== null)
        manual[key] = String(prefill[key]);
    }
  }
  state.manual = manual;
  state.photo = null;
  state.barcode = null;
  state.entryEdit = null;
  openDialog("manual");
}

function updateManualPreview() {
  const m = state.manual;
  if (!m) return;
  const totals = manualPreviewTotals(m);
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("manual-kcal-total", formatNumber(totals.kcal));
  set("manual-preview-protein", formatMacro(totals.protein));
  set("manual-preview-fat", formatMacro(totals.fat));
  set("manual-preview-carbs", formatMacro(totals.carbs));
}

function updateManualAssist() {
  const m = state.manual;
  if (!m) return;
  const suggestions = document.getElementById("manual-suggestions");
  if (suggestions) suggestions.innerHTML = manualSuggestionsMarkup(m);
  const saveCopy = document.getElementById("manual-save-copy");
  if (saveCopy) saveCopy.innerHTML = manualSaveCopy(m.name);
}

function findManualFood(id) {
  return (
    state.savedFoods.find((food) => food.id === id) ??
    state.commonFoods.find((food) => food.id === id) ??
    null
  );
}

function applyManualQuick(id) {
  const food = findManualFood(id);
  const m = state.manual;
  if (!food || !m) return;
  m.name = food.name;
  m.kcal = String(food.per100.kcal);
  m.protein = String(food.per100.protein);
  m.fat = String(food.per100.fat);
  m.carbs = String(food.per100.carbs);
  m.grams = String(food.defaultGrams);
  m.tab = "own";
  m.showSuggestions = false;
  m.error = "";
  renderDialog();
  modalFocus(`[data-action="manual-tab"][data-tab="own"]`);
  haptic("selection");
}

function focusField(selector) {
  window.requestAnimationFrame(() => {
    const input = document.querySelector(selector);
    try {
      input?.focus({ preventScroll: false });
    } catch {
      /* ignore */
    }
  });
}

const MANUAL_FIELD_SELECTORS = {
  name: "#manual-name",
  kcal: "#manual-kcal",
  grams: "#manual-grams",
  protein: "#manual-protein-in",
  fat: "#manual-fat-in",
  carbs: "#manual-carbs-in",
};

const BARCODE_FORM_FIELD_SELECTORS = {
  name: "#bc-name",
  kcal: "#bc-kcal-input",
  grams: "#bc-form-grams",
  protein: "#bc-protein-input",
  fat: "#bc-fat-input",
  carbs: "#bc-carbs-input",
};

function rememberSavedFood(product) {
  if (!product?.code || !product.name || !product.per100) return;
  const key = normalizeFoodName(product.name);
  state.savedFoods = [
    {
      id: product.code,
      name: product.name,
      emoji: "",
      defaultGrams:
        Number.isFinite(Number(product.defaultGrams)) &&
        Number(product.defaultGrams) > 0
          ? Number(product.defaultGrams)
          : 100,
      per100: product.per100,
    },
    ...state.savedFoods.filter(
      (food) =>
        food.id !== product.code && normalizeFoodName(food.name) !== key,
    ),
  ];
}

async function submitManual() {
  const m = state.manual;
  if (!m || m.busy) return;
  const parsed = parseNutritionDraft(m);
  if (!parsed.ok) {
    m.error = parsed.error;
    showDialogError("manual-error", parsed.error);
    if (parsed.field) {
      const selector = MANUAL_FIELD_SELECTORS[parsed.field];
      if (selector) focusField(selector);
    }
    haptic("error");
    return;
  }
  m.error = "";
  hideDialogError("manual-error");
  m.busy = true;
  const button = document.getElementById("manual-submit");
  setButtonBusy(button, true, "Добавляю…");
  try {
    const body = {
      date: state.selectedDate,
      type: m.mealType,
      name: parsed.value.name,
      grams: parsed.value.grams,
      per100: parsed.value.per100,
      source: "manual",
    };
    const res = await api("/diary/entries", { method: "POST", body });
    let savedDish = false;
    let saveFailed = false;
    if (m.saveDish) {
      try {
        const saved = await api("/products/custom", {
          method: "POST",
          body: {
            name: parsed.value.name,
            per100: parsed.value.per100,
            defaultGrams: parsed.value.grams,
          },
        });
        rememberSavedFood(saved?.product);
        savedDish = Boolean(saved?.product?.code);
      } catch {
        saveFailed = true;
      }
    }
    const totals = scalePer100(parsed.value.per100, parsed.value.grams);
    const kcalText = formatNumber(totals.kcal);
    const message = saveFailed
      ? `Добавлено: ${kcalText} ккал, но блюдо не сохранилось в мои`
      : savedDish
        ? `Добавлено: ${kcalText} ккал, блюдо сохранено`
        : `Добавлено: ${kcalText} ккал`;
    handleEntryAdded(res, message, saveFailed ? "error" : "success");
  } catch (error) {
    if (state.manual !== m) return;
    m.busy = false;
    if (button) setButtonBusy(button, false);
    m.error =
      error?.message ?? "Не получилось добавить блюдо. Попробуйте ещё раз.";
    showDialogError("manual-error", m.error);
    haptic("error");
  }
}

/* -------------------------------------------------------------------------- */
/*                              Barcode manual form                           */
/* -------------------------------------------------------------------------- */

function barcodeFormTotals(b) {
  const grams = parseDecimal(b.form.grams);
  if (!Number.isFinite(grams) || grams <= 0)
    return { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  return scalePer100(draftPer100(b.form), grams);
}

function updateBarcodeFormPreview() {
  const b = state.barcode;
  if (!b) return;
  const totals = barcodeFormTotals(b);
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("bcform-kcal", formatNumber(totals.kcal));
  set("bcform-protein", formatMacro(totals.protein));
  set("bcform-fat", formatMacro(totals.fat));
  set("bcform-carbs", formatMacro(totals.carbs));
}

async function submitBarcodeManual() {
  const b = state.barcode;
  if (!b || b.busy) return;
  const parsed = parseNutritionDraft(b.form);
  if (!parsed.ok) {
    b.error = parsed.error;
    showDialogError("barcode-error", parsed.error);
    if (parsed.field) {
      const selector = BARCODE_FORM_FIELD_SELECTORS[parsed.field];
      if (selector) focusField(selector);
    }
    haptic("error");
    return;
  }
  b.error = "";
  hideDialogError("barcode-error");
  b.busy = true;
  const button = document.getElementById("barcode-manual-add-btn");
  setButtonBusy(button, true, "Добавляю…");
  const brand = String(b.form.brand ?? "")
    .trim()
    .slice(0, 100);
  const code = b.code;
  try {
    if (code && b.save) {
      await api("/products/custom", {
        method: "POST",
        body: {
          barcode: code,
          name: parsed.value.name,
          brand: brand || undefined,
          per100: parsed.value.per100,
        },
      });
    }
    const body = {
      date: state.selectedDate,
      type: b.mealType,
      name: parsed.value.name,
      grams: parsed.value.grams,
      per100: parsed.value.per100,
      source: "barcode",
    };
    if (brand) body.brand = brand;
    if (code) body.barcode = code;
    const res = await api("/diary/entries", { method: "POST", body });
    const totals = scalePer100(parsed.value.per100, parsed.value.grams);
    handleEntryAdded(res, `Добавлено: ${formatNumber(totals.kcal)} ккал`);
  } catch (error) {
    if (state.barcode !== b) return;
    b.busy = false;
    if (button) setButtonBusy(button, false);
    b.error =
      error?.message ?? "Не получилось добавить продукт. Попробуйте ещё раз.";
    showDialogError("barcode-error", b.error);
    haptic("error");
  }
}

/* -------------------------------------------------------------------------- */
/*                              Entry edit dialog                             */
/* -------------------------------------------------------------------------- */

function openEntryDialog(id) {
  const entry = state.day?.entries?.find((item) => item.id === id);
  if (!entry) return;
  state.entryEdit = {
    entry,
    grams: entry.grams,
    type: entry.type,
    busy: false,
    error: "",
    confirmDelete: false,
  };
  openDialog("entry");
}

function entryPreviewTotals(e) {
  return scalePer100(e.entry.per100, e.grams);
}

function entryDialogMarkup() {
  const e = state.entryEdit;
  if (!e) return "";
  const entry = e.entry;
  const totals = entryPreviewTotals(e);
  const max = Math.max(1000, Math.ceil(e.grams / 100) * 100 + 200);
  const presets = [];
  if (Math.abs(e.grams - entry.grams) > 0.05)
    presets.push({
      label: `Как было, ${formatMacro(entry.grams)} г`,
      grams: entry.grams,
    });
  const sourceNote = entry.brand
    ? entry.brand
    : entry.barcode
      ? `Штрихкод ${entry.barcode}`
      : entry.source === "photo"
        ? "Распознано по фото"
        : entry.source === "barcode"
          ? "Добавлено по штрихкоду"
          : "Добавлено вручную";
  const composition =
    entry.components?.length > 1
      ? `<p class="form-hint">Состав: ${escapeHtml(entry.components.map((c) => `${c.name} ${formatMacro(c.grams)} г`).join(", "))}</p>`
      : "";
  return `
    ${sheetHeadMarkup("Запись в дневнике", "Можно изменить порцию, приём пищи или удалить запись.")}
    <div class="entry-detail-card">
      <span class="entry-detail-text"><b>${escapeHtml(entry.name)}</b><span>${escapeHtml(sourceNote)}</span></span>
    </div>
    <div class="field-block">
      <span class="field-label">Приём пищи</span>
      ${mealChipsMarkup("entry", e.type)}
    </div>
    ${amountCardMarkup({ prefix: "entry", grams: e.grams, max, step: 10, presets })}
    <div class="preview-kcal"><b id="entry-kcal">${formatNumber(totals.kcal)}</b><span>ккал в порции</span></div>
    ${previewMacrosMarkup("entry", totals)}
    ${composition}
    <p class="form-error" id="entry-error" role="alert" ${e.error ? "" : "hidden"}>${icon("warning-circle")}<span>${escapeHtml(e.error || "")}</span></p>
    ${
      e.confirmDelete
        ? `<div class="confirm-panel">
            <p>Удалить «${escapeHtml(entry.name)}» из дневника? Это действие нельзя отменить.</p>
            <div class="confirm-actions">
              <button class="secondary-btn" type="button" data-action="entry-cancel-delete" data-autofocus>Оставить</button>
              <button class="primary-btn danger-solid" type="button" data-action="entry-confirm-delete">${icon("trash")}<span>Удалить</span></button>
            </div>
          </div>`
        : `<div class="entry-actions">
            <button class="primary-btn" type="button" id="entry-save-btn" data-action="entry-save" data-autofocus>${icon("check")}<span>Сохранить изменения</span></button>
            <button class="primary-btn danger-ghost" type="button" data-action="entry-ask-delete">${icon("trash")}<span>Удалить запись</span></button>
          </div>`
    }
    <p class="sheet-note">${entry.source === "photo" ? "КБЖУ рассчитаны по фото и могут быть приблизительными." : "КБЖУ указаны на 100 г, порция пересчитывается автоматически."}</p>`;
}

function updateEntryEditAmounts() {
  const e = state.entryEdit;
  if (!e) return;
  const totals = entryPreviewTotals(e);
  const set = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  set("entry-kcal", formatNumber(totals.kcal));
  set("entry-protein", formatMacro(totals.protein));
  set("entry-fat", formatMacro(totals.fat));
  set("entry-carbs", formatMacro(totals.carbs));
}

async function saveEntryEdit() {
  const e = state.entryEdit;
  if (!e || e.busy) return;
  const grams = Number(e.grams);
  if (!Number.isFinite(grams) || grams < 1 || grams > 5000) {
    e.error = "Укажите порцию от 1 до 5000 г.";
    showDialogError("entry-error", e.error);
    haptic("error");
    return;
  }
  e.error = "";
  hideDialogError("entry-error");
  e.busy = true;
  const button = document.getElementById("entry-save-btn");
  setButtonBusy(button, true, "Сохраняю…");
  try {
    const res = await api("/diary/entries", {
      method: "PATCH",
      body: {
        date: state.selectedDate,
        id: e.entry.id,
        grams: Math.round(grams * 10) / 10,
        type: e.type,
      },
    });
    state.day = res.day;
    state.stats = null;
    closeDialog();
    renderMain({ preserveScroll: true });
    showToast("Запись обновлена");
    haptic("success");
  } catch (error) {
    if (state.entryEdit !== e) return;
    e.busy = false;
    if (button) setButtonBusy(button, false);
    e.error =
      error?.message ?? "Не получилось сохранить запись. Попробуйте ещё раз.";
    showDialogError("entry-error", e.error);
    haptic("error");
  }
}

async function deleteEntry() {
  const e = state.entryEdit;
  if (!e || e.busy) return;
  e.error = "";
  hideDialogError("entry-error");
  e.busy = true;
  try {
    const query = `date=${encodeURIComponent(state.selectedDate)}&id=${encodeURIComponent(e.entry.id)}`;
    const res = await api(`/diary/entries?${query}`, { method: "DELETE" });
    state.day = res.day;
    state.stats = null;
    closeDialog();
    renderMain({ preserveScroll: true });
    showToast("Запись удалена");
    haptic("success");
  } catch (error) {
    if (state.entryEdit !== e) return;
    e.busy = false;
    e.error =
      error?.message ?? "Не получилось удалить запись. Попробуйте ещё раз.";
    showDialogError("entry-error", e.error);
    haptic("error");
  }
}

/* -------------------------------------------------------------------------- */
/*                            Portion + meal controls                         */
/* -------------------------------------------------------------------------- */

function currentFlowGrams(context) {
  if (context === "photo") return Number(state.photo?.grams) || 0;
  if (context === "barcode") return Number(state.barcode?.grams) || 0;
  if (context === "entry") return Number(state.entryEdit?.grams) || 0;
  return 0;
}

function updateFlowTotals(context) {
  if (context === "photo") updatePhotoAmounts();
  else if (context === "barcode") updateBarcodeFoundAmounts();
  else if (context === "entry") updateEntryEditAmounts();
}

function setFlowGrams(context, value, { skipInput = false } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return;
  const next = clamp(Math.round(n * 10) / 10, 1, 5000);
  if (context === "photo" && state.photo) state.photo.grams = next;
  else if (context === "barcode" && state.barcode) state.barcode.grams = next;
  else if (context === "entry" && state.entryEdit) state.entryEdit.grams = next;
  else return;
  const input = document.getElementById(`${context}-grams-input`);
  if (input && !skipInput) input.value = formatEditable(next);
  const range = document.getElementById(`${context}-grams-range`);
  if (range) {
    if (next > Number(range.max))
      range.max = String(Math.ceil(next / 500) * 500);
    range.value = String(clamp(next, Number(range.min), Number(range.max)));
  }
  const total = dialogEl.querySelector(`[data-grams-total="${context}"]`);
  if (total) total.textContent = `≈ ${formatMacro(next)} г`;
  updateFlowTotals(context);
}

function selectMeal(context, meal) {
  if (!MEAL_TYPES.includes(meal)) return;
  if (context === "photo" && state.photo) state.photo.mealType = meal;
  else if (context === "barcode" && state.barcode)
    state.barcode.mealType = meal;
  else if (context === "manual" && state.manual) state.manual.mealType = meal;
  else if (context === "entry" && state.entryEdit) state.entryEdit.type = meal;
  else return;
  dialogEl
    .querySelectorAll(`[data-action="select-meal"][data-context="${context}"]`)
    .forEach((chip) =>
      chip.setAttribute("aria-pressed", String(chip.dataset.meal === meal)),
    );
  haptic("selection");
}

function handleEntryAdded(res, message, kind = "success") {
  state.day = res.day;
  state.selectedDate = res.day.date;
  state.stats = null;
  state.statsError = "";
  state.view = "home";
  state.screen = "app";
  if (dialogEl.open) dialogEl.close();
  renderMain();
  showToast(message || "Добавлено в дневник", kind);
  haptic(kind === "error" ? "warning" : "success");
}

/* -------------------------------------------------------------------------- */
/*                            Navigation + statistics                         */
/* -------------------------------------------------------------------------- */

function switchView(view) {
  if (!["home", "progress", "profile"].includes(view)) return;
  if (!state.profile) {
    startOnboarding("create");
    return;
  }
  if (state.view === view) {
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
    return;
  }
  state.view = view;
  haptic("selection");
  if (view === "progress") {
    const needsLoad = !state.stats && !state.statsLoading;
    if (needsLoad) {
      state.statsLoading = true;
      state.statsError = "";
    }
    renderMain({ scrollTop: true });
    if (needsLoad) void loadStats();
    return;
  }
  renderMain({ scrollTop: true });
}

function openDay(date) {
  if (!date) return;
  state.view = "home";
  window.scrollTo(0, 0);
  void loadDay(date, { preserve: true });
}

/* -------------------------------------------------------------------------- */
/*                                 Event wiring                               */
/* -------------------------------------------------------------------------- */

async function handleAction(action, target, event) {
  switch (action) {
    case "retry-boot":
      void boot();
      break;
    case "ob-back":
      obBack();
      break;
    case "ob-next":
      void obNext();
      break;
    case "ob-sex":
      if (!state.ob) return;
      state.ob.data.sex = target.dataset.value;
      saveDraft();
      renderOnboarding();
      haptic("selection");
      break;
    case "ob-goal":
      if (!state.ob) return;
      state.ob.data.goal = target.dataset.value;
      if (state.ob.data.goal === "maintain") state.ob.data.targetWeightKg = "";
      state.ob.error = "";
      saveDraft();
      renderOnboarding();
      haptic("selection");
      break;
    case "ob-activity":
      if (!state.ob) return;
      state.ob.data.activity = target.dataset.value;
      saveDraft();
      renderOnboarding();
      haptic("selection");
      break;
    case "ob-num":
      obStepNumber(target.dataset.field, Number(target.dataset.delta));
      break;
    case "switch-view":
      switchView(target.dataset.view);
      break;
    case "select-date": {
      const date = target.dataset.date;
      if (!date || (date === state.selectedDate && state.day?.date === date))
        return;
      haptic("selection");
      void loadDay(date, { preserve: true });
      break;
    }
    case "retry-stats":
      void loadStats();
      break;
    case "go-home":
      switchView("home");
      break;
    case "open-day":
      openDay(target.dataset.date);
      break;
    case "open-entry":
      openEntryDialog(target.dataset.id);
      break;
    case "edit-profile":
      if (state.profile) startOnboarding("edit");
      else startOnboarding("create");
      break;
    case "open-add":
      openAddChooser(defaultMealType());
      break;
    case "add-to-meal":
      openAddChooser(target.dataset.meal);
      break;
    case "pick-photo":
      pickPhoto(defaultMealType());
      break;
    case "open-barcode":
      openBarcodeFlow(defaultMealType());
      break;
    case "open-manual":
      openManualFlow(null, defaultMealType());
      break;
    case "add-photo":
      pickPhoto(state.addMeal);
      break;
    case "add-barcode":
      openBarcodeFlow(state.addMeal);
      break;
    case "add-manual":
      openManualFlow(null, state.addMeal);
      break;
    case "dialog-close":
      closeDialog();
      break;
    case "photo-retry":
      void requestPhotoRecognition();
      break;
    case "pick-photo-again":
      photoPickAgain();
      break;
    case "photo-to-manual":
      photoToManual();
      break;
    case "photo-add":
      void addPhotoEntry();
      break;
    case "select-meal":
      selectMeal(target.dataset.context, target.dataset.meal);
      break;
    case "grams-step": {
      const context = target.dataset.context;
      const next =
        currentFlowGrams(context) + Number(target.dataset.delta || 0);
      setFlowGrams(context, next);
      haptic("selection");
      break;
    }
    case "grams-set": {
      const context = target.dataset.context;
      setFlowGrams(context, Number(target.dataset.grams));
      haptic("selection");
      break;
    }
    case "manual-tab": {
      const m = state.manual;
      if (!m) return;
      m.tab = target.dataset.tab === "library" ? "library" : "own";
      m.error = "";
      renderDialog();
      modalFocus(`[data-action="manual-tab"][data-tab="${m.tab}"]`);
      haptic("selection");
      break;
    }
    case "manual-quick":
      applyManualQuick(target.dataset.id);
      break;
    case "barcode-retry-camera":
      restartBarcodeCamera();
      break;
    case "barcode-retry-lookup":
      barcodeRetryLookup();
      break;
    case "barcode-rescan":
      rescanBarcode();
      break;
    case "barcode-add":
      void addFoundBarcode();
      break;
    case "entry-save":
      void saveEntryEdit();
      break;
    case "entry-ask-delete":
      if (!state.entryEdit) return;
      state.entryEdit.confirmDelete = true;
      state.entryEdit.error = "";
      renderDialog();
      modalFocus('[data-action="entry-cancel-delete"]');
      break;
    case "entry-cancel-delete":
      if (!state.entryEdit) return;
      state.entryEdit.confirmDelete = false;
      renderDialog();
      modalFocus('[data-action="entry-save"]');
      break;
    case "entry-confirm-delete":
      void deleteEntry();
      break;
    default:
      break;
  }
}

function handleDocumentClick(event) {
  const element = event.target instanceof Element ? event.target : null;
  const target = element?.closest("[data-action]");
  if (!target) return;
  if (target instanceof HTMLButtonElement && target.disabled) return;
  void handleAction(target.dataset.action, target, event);
}

function handleDocumentInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.matches("[data-ob-field]")) {
    const ob = state.ob;
    if (!ob) return;
    const field = target.dataset.obField;
    const normalized = obNormalizeField(field, target.value);
    if (
      (field === "age" || field === "heightCm") &&
      target.value !== normalized
    )
      target.value = normalized;
    ob.data[field] = normalized;
    syncFitValue(target);
    saveDraft();
    updateOnboardingCta();
    return;
  }
  if (target.matches("[data-manual-field]") && state.manual) {
    state.manual[target.dataset.manualField] = target.value;
    target.removeAttribute("aria-invalid");
    hideDialogError("manual-error");
    updateManualPreview();
    if (target.dataset.manualField === "name") {
      state.manual.showSuggestions = true;
      updateManualAssist();
    }
    return;
  }
  if (target.matches("[data-bc-field]") && state.barcode) {
    state.barcode.form[target.dataset.bcField] = target.value;
    target.removeAttribute("aria-invalid");
    hideDialogError("barcode-error");
    updateBarcodeFormPreview();
    return;
  }
  if (target.id === "photo-name" && state.photo?.result) {
    state.photo.result.dish = target.value;
    hideDialogError("photo-error");
    return;
  }
  if (target.id === "barcode-code-input" && state.barcode) {
    const digits = target.value.replace(/\D/g, "").slice(0, 14);
    if (target.value !== digits) target.value = digits;
    state.barcode.manualCode = digits;
    hideDialogError("barcode-error");
    return;
  }
  if (target.matches('input[type="range"][id$="-grams-range"]')) {
    const context = target.id.slice(0, -"-grams-range".length);
    setFlowGrams(context, Number(target.value));
    return;
  }
  if (target.matches('input[id$="-grams-input"]')) {
    const context = target.id.slice(0, -"-grams-input".length);
    const raw = target.value.trim();
    const n = parseDecimal(raw);
    if (raw !== "" && Number.isFinite(n) && n >= 1 && n <= 5000) {
      setFlowGrams(context, n, { skipInput: true });
    }
  }
}

function handleDocumentChange(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "bc-save" && state.barcode)
    state.barcode.save = target.checked;
  else if (target.id === "manual-save-dish" && state.manual)
    state.manual.saveDish = target.checked;
}

function handleDocumentFocusOut(event) {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.matches('input[id$="-grams-input"]')) {
    const context = target.id.slice(0, -"-grams-input".length);
    target.value = formatEditable(currentFlowGrams(context));
  } else if (target.matches("[data-ob-field]") && state.ob) {
    const field = target.dataset.obField;
    if (field === "age" || field === "heightCm") {
      const normalized = obNormalizeField(field, target.value);
      if (normalized === "") return;
      target.value = normalized;
      state.ob.data[field] = normalized;
      syncFitValue(target);
      saveDraft();
      updateOnboardingCta();
    }
  }
}

function handleDocumentSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  if (form.id === "barcode-code-form") {
    event.preventDefault();
    const input = form.querySelector("#barcode-code-input");
    const code = String(input?.value ?? "").replace(/\D/g, "");
    if (!/^\d{8,14}$/.test(code)) {
      if (state.barcode)
        state.barcode.error = "Введите от 8 до 14 цифр штрихкода.";
      showDialogError("barcode-error", "Введите от 8 до 14 цифр штрихкода.");
      input?.setAttribute("aria-invalid", "true");
      input?.focus();
      haptic("error");
      return;
    }
    input?.removeAttribute("aria-invalid");
    if (state.barcode) state.barcode.manualCode = code;
    void lookupBarcode(code);
    return;
  }
  if (form.id === "manual-form") {
    event.preventDefault();
    void submitManual();
    return;
  }
  if (form.id === "barcode-manual-form") {
    event.preventDefault();
    void submitBarcodeManual();
  }
}

function handleDocumentKeydown(event) {
  if (event.key !== "Enter") return;
  const target = event.target;
  if (target instanceof HTMLInputElement && target.matches("[data-ob-field]")) {
    event.preventDefault();
    if (obCanProceed() && !state.ob?.busy) void obNext();
  }
}

function handleImageError(event) {
  const target = event.target;
  if (!(target instanceof HTMLImageElement)) return;
  const thumb = target.closest(".product-thumb");
  if (thumb) {
    target.remove();
    if (!thumb.querySelector("svg"))
      thumb.insertAdjacentHTML("beforeend", icon("bowl-food"));
  }
}

function handlePhotoInputChange() {
  const file = photoInput.files?.[0];
  photoInput.value = "";
  if (file) void handlePhotoFile(file);
}

function handleBarcodeFileInputChange() {
  const file = barcodeFileInput.files?.[0];
  barcodeFileInput.value = "";
  if (file) void handleBarcodeImageFile(file);
}

function init() {
  initTelegram();
  installDialogFallback();
  dialogEl.addEventListener("close", handleDialogClosed);
  document.addEventListener("click", handleDocumentClick);
  document.addEventListener("input", handleDocumentInput);
  document.addEventListener("change", handleDocumentChange);
  document.addEventListener("focusout", handleDocumentFocusOut);
  document.addEventListener("submit", handleDocumentSubmit);
  document.addEventListener("keydown", handleDocumentKeydown);
  document.addEventListener("error", handleImageError, true);
  photoInput.addEventListener("change", handlePhotoInputChange);
  barcodeFileInput.addEventListener("change", handleBarcodeFileInputChange);
  void boot();
}

init();
