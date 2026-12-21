import {
  TELEGRAM_WIDGETS,
  noteWidgetRefusal,
  widgetProblem,
  widgetsRefused,
} from "../../agent/lib/telegram-widget.ts";
import {
  weatherText,
  weatherHtml,
  weatherPng,
  type Forecast,
  type WeatherView,
} from "./weather-card.ts";

type Send = (
  method: string,
  body: Record<string, unknown>,
) => Promise<{ ok?: boolean; description?: unknown; result?: unknown }>;
type Place = { id: number; name: string; latitude: number; longitude: number };
type Metric = number | null;
type WeatherData = {
  current: {
    time: string;
    weather_code: Metric;
    is_day: Metric;
    temperature_2m: Metric;
    apparent_temperature: Metric;
    wind_speed_10m: Metric;
  };
  hourly: {
    time: string[];
    temperature_2m: Metric[];
    weather_code: Metric[];
    is_day: Metric[];
    precipitation_probability: Metric[];
  };
  daily: {
    time: string[];
    weather_code: Metric[];
    temperature_2m_min: Metric[];
    temperature_2m_max: Metric[];
    precipitation_probability_max: Metric[];
  };
};
const GEO = "https://geocoding-api.open-meteo.com/v1/";
const cache = new Map<number, { expires: number; data: Forecast }>();
async function json<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
  if (!res.ok) throw new Error("Weather unavailable");
  return (await res.json()) as T;
}

function condition(code: Metric, day: Metric = 1): [Forecast["sky"], string] {
  switch (code) {
    case 0:
      return [day === 0 ? "moon" : "sun", "Ясно"];
    case 1:
    case 2:
      return [
        day === 0 ? "cloud" : "part",
        code === 1 ? "Малооблачно" : "Переменная облачность",
      ];
    case 3:
      return ["cloud", "Пасмурно"];
    case 45:
    case 48:
      return ["fog", "Туман"];
    case 51:
    case 53:
    case 55:
      return ["rain", "Морось"];
    case 56:
    case 57:
    case 66:
    case 67:
      return ["rain", "Ледяной дождь"];
    case 61:
    case 63:
    case 65:
      return [
        "rain",
        code === 61
          ? "Небольшой дождь"
          : code === 65
            ? "Сильный дождь"
            : "Дождь",
      ];
    case 71:
    case 73:
    case 75:
    case 77:
      return [
        "snow",
        code === 71 ? "Небольшой снег" : code === 75 ? "Сильный снег" : "Снег",
      ];
    case 80:
    case 81:
    case 82:
      return ["rain", "Ливень"];
    case 85:
    case 86:
      return ["snow", "Снегопад"];
    case 95:
    case 96:
    case 99:
      return ["storm", code === 95 ? "Гроза" : "Гроза с градом"];
    default:
      return ["cloud", ""];
  }
}
function rounded(n: Metric) {
  if (typeof n !== "number" || !Number.isFinite(n))
    throw new Error("Missing temperature");
  return Math.round(n);
}

export function parseWeather(city: string, data: WeatherData): Forecast {
  const { current: c, hourly: h, daily: d } = data;
  const [sky, summary] = condition(c.weather_code, c.is_day);
  // All timestamps are local to the requested place, including the hours after midnight.
  const start = h.time.findIndex((t) => t > c.time);
  if (start < 0 || start + 12 >= h.time.length)
    throw new Error("Incomplete hourly forecast");
  return {
    city,
    date: new Date(c.time.slice(0, 10) + "T12:00:00Z").toLocaleDateString("ru-RU", {
      day: "numeric", month: "long", timeZone: "UTC",
    }),
    time: c.time.slice(11, 16),
    sky,
    summary,
    night: c.is_day === 0,
    temperature: rounded(c.temperature_2m),
    feels:
      c.apparent_temperature == null ? null : rounded(c.apparent_temperature),
    wind: c.wind_speed_10m ?? null,
    hours: Array.from({ length: 5 }, (_, k) => {
      const i = start + k * 3;
      return {
        label: h.time[i].slice(11, 16),
        temperature: rounded(h.temperature_2m[i]),
        sky: condition(h.weather_code[i], h.is_day[i])[0],
        wet: h.precipitation_probability[i] ?? null,
      };
    }),
    days: ["Сегодня", "Завтра", d.time[2].slice(5).split("-").reverse().join(".")].map((label, i) => ({
      label,
      low: rounded(d.temperature_2m_min[i]),
      high: rounded(d.temperature_2m_max[i]),
      sky: condition(d.weather_code[i])[0],
      wet: d.precipitation_probability_max[i] ?? null,
    })),
  };
}

async function forecast(place: Place): Promise<Forecast> {
  const { id, name, latitude, longitude } = place;
  if (
    !Number.isSafeInteger(id) ||
    !name ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  )
    throw new Error("Invalid place");
  const cached = cache.get(id);
  if (cached && cached.expires > Date.now()) return cached.data;
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    timezone: "auto",
    forecast_days: "3",
    wind_speed_unit: "ms",
    current:
      "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m",
    hourly: "temperature_2m,weather_code,is_day,precipitation_probability",
    daily:
      "weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max",
  });
  const result = parseWeather(
    name,
    await json<WeatherData>(
      "https://api.open-meteo.com/v1/forecast?" + params.toString(),
    ),
  );
  for (const [key, entry] of cache)
    if (entry.expires <= Date.now() || cache.size >= 64) cache.delete(key);
  cache.set(id, { data: result, expires: Date.now() + 600000 });
  return result;
}

// Telegram can reuse the photo after the first upload. Entries expire with the
// public city forecast and never hold a chat ID, message ID or user input.
const photos = new WeakMap<Forecast, Partial<Record<WeatherView, string>>>();

async function photo(
  send: Send,
  chat: number,
  id: number,
  w: Forecast,
  view: WeatherView,
  messageId?: number,
) {
  const files = photos.get(w) ?? {};
  const image = files[view] ?? await weatherPng(w, view).catch(() => null);
  if (!image) return false;
  const tab = (v: WeatherView, label: string) => ({
    text: (v === view ? "✓ " : "") + label,
    callback_data: `gf:wx:${id}:${v}`,
    ...(v === view ? { style: "primary" } : {}),
  });
  // A short source line also keeps Telegram's timestamp off the last data point.
  const prefix = w.date + " · ";
  const attribution = {
    caption: prefix + "Open-Meteo",
    caption_entities: [
      { type: "text_link", offset: prefix.length, length: "Open-Meteo".length, url: "https://open-meteo.com/" },
    ],
  };
  const body = {
    chat_id: chat,
    reply_markup: {
      inline_keyboard: [[tab("hours", "По часам"), tab("days", "3 дня")]],
    },
  };
  const result =
    messageId === undefined
      ? await send("sendPhoto", { ...body, ...attribution, photo: image })
      : await send("editMessageMedia", {
          ...body,
          message_id: messageId,
          ...(typeof image === "string" ? {} : { photo: image }),
          media: { type: "photo", media: typeof image === "string" ? image : "attach://photo", ...attribution },
        });
  const message = result.result as { photo?: {file_id?:string}[] } | undefined;
  const file = message?.photo?.at(-1)?.file_id;
  if (result.ok && file) {
    files[view] = file;
    photos.set(w, files);
  }
  return (
    result.ok === true ||
    /message is not modified/i.test(String(result.description))
  );
}

export async function showWeather(
  chat: number,
  city: string,
  send: Send,
  view: WeatherView,
) {
  const search = async (q: string) =>
    (
      await json<{ results?: Place[] }>(
        GEO + "search?count=1&language=ru&name=" + encodeURIComponent(q),
      )
    ).results?.[0];
  let place = await search(city);
  if (!place && /[еи]$/iu.test(city) && city.length > 4)
    place = await search(city.slice(0, -1));
  if (!place) return false;
  const w = await forecast(place);
  const caption = weatherText(w);
  if (TELEGRAM_WIDGETS === "auto" && !widgetsRefused()) {
    const html = weatherHtml(w, view);
    if (!widgetProblem(html)) {
      const answer = await send("sendWidget", { chat_id: chat, html, caption });
      if (answer.ok) return true;
      noteWidgetRefusal(String(answer.description));
    }
  }
  if (await photo(send, chat, place.id, w, view)) return true;
  await send("sendMessage", { chat_id: chat, text: caption });
  return true;
}

export async function changeWeather(
  chat: number,
  messageId: number,
  data: string,
  send: Send,
) {
  const m = /^gf:wx:(\d{1,12}):(hours|days)$/.exec(data);
  if (!m) return false;
  const id = Number(m[1]);
  const cached = cache.get(id);
  const w =
    cached && cached.expires > Date.now()
      ? cached.data
      : await forecast(await json<Place>(GEO + "get?language=ru&id=" + id));
  return photo(
    send,
    chat,
    id,
    w,
    m[2] === "hours" ? "hours" : "days",
    messageId,
  );
}
