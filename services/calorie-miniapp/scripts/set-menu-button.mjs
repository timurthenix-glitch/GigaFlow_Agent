#!/usr/bin/env node
/**
 * Устанавливает постоянную кнопку Mini App рядом с полем ввода в Telegram.
 *
 *   node services/calorie-miniapp/scripts/set-menu-button.mjs [https-url]
 *
 * Токен берётся из TELEGRAM_BOT_TOKEN (systemd EnvironmentFile или .env).
 */
const token = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
const url = (
  process.argv[2] ||
  process.env.MINIAPP_PUBLIC_URL ||
  "https://gigaflow.48.103.239.38.nip.io/miniapp/"
).trim();

if (!token) {
  console.error("TELEGRAM_BOT_TOKEN is required");
  process.exit(1);
}
if (!/^https:\/\//.test(url)) {
  console.error("Mini App URL must start with https://");
  process.exit(1);
}
if (url.length > 512) {
  console.error("Mini App URL is too long");
  process.exit(1);
}

const response = await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    menu_button: {
      type: "web_app",
      text: "Калории",
      web_app: { url },
    },
  }),
  signal: AbortSignal.timeout(20_000),
});
let payload;
try {
  payload = await response.json();
} catch {
  payload = null;
}
if (!response.ok || !payload?.ok) {
  console.error(`Telegram API error (${response.status}): ${payload?.description ?? "unknown"}`);
  process.exit(1);
}
console.log(`Menu button set: ${url}`);
