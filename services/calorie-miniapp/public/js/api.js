export class ApiError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

let fallbackWebApp = null;
let capturedWebApp = null;

function launchParams() {
  const hash = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : "");
  const query = new URLSearchParams(location.search);
  return (key) => hash.get(key) ?? query.get(key);
}

function darkByHex(value) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(value ?? "").trim());
  if (!match) return null;
  const number = Number.parseInt(match[1], 16);
  const luminance =
    (0.2126 * ((number >> 16) & 255) + 0.7152 * ((number >> 8) & 255) + 0.0722 * (number & 255)) / 255;
  return luminance < 0.45;
}

/**
 * Минимальная замена telegram-web-app.js: Telegram кладёт initData и тему в hash
 * ссылки (tgWebAppData / tgWebAppThemeParams). Нужна, если официальный SDK не
 * загрузился (медленная сеть, блокировка telegram.org) — приложение всё равно
 * стартует. Если SDK доступен, getTelegram() предпочитает его.
 */
function createTelegramFallback() {
  const get = launchParams();
  const initData = String(get("tgWebAppData") ?? "").trim();
  if (!initData) return null;
  let user = {};
  try {
    user = JSON.parse(new URLSearchParams(initData).get("user") ?? "{}");
  } catch {
    user = {};
  }
  let themeParams = {};
  try {
    themeParams = JSON.parse(get("tgWebAppThemeParams") ?? "{}");
  } catch {
    themeParams = {};
  }
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const fixedScheme = darkByHex(themeParams.bg_color);
  const listeners = new Map();
  const emit = (event) => {
    for (const callback of listeners.get(event) ?? []) {
      try {
        callback({});
      } catch {
        /* ignore */
      }
    }
  };
  fallbackWebApp = {
    initData,
    initDataUnsafe: { user },
    colorScheme: (fixedScheme ?? Boolean(media?.matches)) ? "dark" : "light",
    themeParams,
    platform: get("tgWebAppPlatform") ?? "",
    version: get("tgWebAppVersion") ?? "",
    isExpanded: true,
    viewportHeight: window.innerHeight,
    ready() {},
    expand() {},
    close() {
      try {
        window.Telegram?.WebApp?.close?.();
      } catch {
        /* ignore */
      }
    },
    disableVerticalSwipes() {},
    setHeaderColor(color) {
      if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) {
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", color);
      }
    },
    setBackgroundColor() {},
    onEvent(event, callback) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(callback);
    },
    offEvent(event, callback) {
      listeners.set(event, (listeners.get(event) ?? []).filter((item) => item !== callback));
    },
    HapticFeedback: { impactOccurred() {}, notificationOccurred() {}, selectionChanged() {} },
  };
  if (fixedScheme === null && media) {
    media.addEventListener?.("change", (event) => {
      if (!fallbackWebApp || window.Telegram?.WebApp) return;
      fallbackWebApp.colorScheme = event.matches ? "dark" : "light";
      emit("themeChanged");
    });
  }
  return fallbackWebApp;
}

export function getTelegram() {
  const sdk = window.Telegram?.WebApp;
  if (sdk && typeof sdk.initData === "string" && sdk.initData.trim()) {
    capturedWebApp = sdk;
    return sdk;
  }
  if (capturedWebApp && typeof capturedWebApp.initData === "string" && capturedWebApp.initData.trim()) {
    return capturedWebApp;
  }
  const fallback = fallbackWebApp ?? createTelegramFallback();
  if (fallback) return fallback;
  return sdk ?? null;
}

/**
 * Официальный telegram-web-app.js грузим только если готового объекта с initData
 * ещё нет (в реальном Telegram без SDK). Так он не может перезаписать рабочий
 * объект, а при недоступности telegram.org приложение остаётся на hash-fallback.
 */
export function loadTelegramSdk() {
  if (window.Telegram?.WebApp?.initData) return;
  if (document.querySelector('script[data-gf-telegram-sdk]')) return;
  const script = document.createElement("script");
  script.src = "https://telegram.org/js/telegram-web-app.js";
  script.async = true;
  script.dataset.gfTelegramSdk = "true";
  script.onerror = () => {};
  (document.head ?? document.documentElement).appendChild(script);
}

export function getInitData() {
  const tg = getTelegram();
  return typeof tg?.initData === "string" ? tg.initData.trim() : "";
}

export async function api(path, { method = "GET", body, signal } = {}) {
  const initData = getInitData();
  if (!initData) {
    throw new ApiError("NO_TELEGRAM", "Откройте приложение через Telegram.");
  }
  let response;
  try {
    response = await fetch(new URL(`./api${path}`, document.baseURI), {
      method,
      headers: {
        "X-Telegram-Init-Data": initData,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError("NETWORK", "Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
  }
  let data = null;
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    throw new ApiError(
      data?.error?.code ?? "HTTP_ERROR",
      data?.error?.message ?? "Не получилось выполнить действие. Попробуйте ещё раз.",
      response.status,
    );
  }
  return data;
}
