export class ApiError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export function getTelegram() {
  return window.Telegram?.WebApp ?? null;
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
