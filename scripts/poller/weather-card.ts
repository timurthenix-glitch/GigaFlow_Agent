import { execFile } from "node:child_process";

type Sky =
  "sun" | "moon" | "part" | "cloud" | "fog" | "rain" | "snow" | "storm";
type Interval = { label: string; sky: Sky; wet: number | null };
export type WeatherView = "hours" | "days";
export type Forecast = {
  city: string;
  date: string;
  time: string;
  night: boolean;
  sky: Sky;
  summary: string;
  temperature: number;
  feels: number | null;
  wind: number | null;
  hours: (Interval & { temperature: number })[];
  days: (Interval & { low: number; high: number })[];
};

const temp = (v: number) =>
  (v < 0 ? "−" : v > 0 ? "+" : "") + Math.abs(v) + "°";
const percent = (v: number | null) => (v === null ? "—" : v + "%");
const xml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const skyEmoji: Record<Sky, string> = {
  sun: "☀️",
  moon: "🌙",
  part: "⛅",
  cloud: "☁️",
  fog: "🌫️",
  rain: "🌧️",
  snow: "🌨️",
  storm: "⛈️",
};
function details(w: Forecast) {
  return [
    w.feels === null ? "" : "Ощущается как " + temp(w.feels),
    w.wind === null
      ? ""
      : "Ветер " +
        w.wind.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) +
        " м/с",
  ]
    .filter(Boolean)
    .join("  ·  ");
}
export function weatherText(w: Forecast) {
  return [
    `${skyEmoji[w.sky]} ${w.city} · ${temp(w.temperature)}C`,
    w.summary,
    details(w),
    ...w.days.map(
      (d) =>
        `${skyEmoji[d.sky]} ${d.label}   ${temp(d.low)} / ${temp(d.high)}   💧 ${percent(d.wet)}`,
    ),
    "Open-Meteo",
  ]
    .filter(Boolean)
    .join("\n");
}

// Use the same vector artwork in the native widget and on clients served a photo.
function icon(sky: Sky, x: number, y: number, size: number) {
  const sun =
    '<circle cx="32" cy="31" r="15" fill="url(#sun)"/><path d="M32 6v5m0 40v5M7 31h5m40 0h5M14 13l4 4m28 28 4 4M14 49l4-4m28-28 4-4" stroke="#ffe590" stroke-width="3.5" stroke-linecap="round"/>';
  const moon =
    '<path d="M40 9A23 23 0 1 0 55 42A21 21 0 0 1 40 9" fill="#ffefc1"/><path d="m49 15 1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8Z" fill="white"/>';
  const cloud =
    '<path d="M16 41a11 11 0 0 1-1-22 16 16 0 0 1 31 1 10.5 10.5 0 1 1 2 21Z" fill="url(#cloud)"/>';
  const extras: Partial<Record<Sky, string>> = {
    rain: '<path d="M22 46l-4 9m15-9-5 12m16-12-4 9" stroke="#86edff" stroke-width="4" stroke-linecap="round"/>',
    fog: '<path d="M12 47h38m-32 7h25" stroke="#d3e2f6" stroke-width="3" stroke-linecap="round"/>',
    storm: '<path d="M32 32h10L32 44h7L23 61l5-14h-6Z" fill="#ffda59"/>',
    snow: [19, 32, 45]
      .map(
        (cx, i) =>
          `<path transform="translate(${cx} ${i === 1 ? 55 : 49})" d="M0-5V5M-4-2.5l8 5m0-5-8 5" stroke="white" stroke-width="2" stroke-linecap="round"/>`,
      )
      .join(""),
  };
  const art =
    sky === "sun"
      ? sun
      : sky === "moon"
        ? moon
        : sky === "part"
          ? `<g transform="translate(19 -2) scale(.72)">${sun}</g><g transform="translate(-1 13) scale(.94)">${cloud}</g>`
          : sky === "cloud"
            ? `<g transform="translate(8 1) scale(.86)" opacity=".55">${cloud}</g><g transform="translate(-3 11)">${cloud}</g>`
            : cloud + (extras[sky] ?? "");
  return `<g transform="translate(${x} ${y}) scale(${size / 64})">${art}</g>`;
}

const label = (
  x: number,
  y: number,
  text: string,
  size: number,
  anchor = "start",
  weight = 400,
  color = "#fff",
) =>
  `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" font-weight="${weight}" fill="${color}">${xml(text)}</text>`;

function precipitation(x: number, y: number, wet: number | null) {
  const text = percent(wet);
  const left = x - (text.length * 8 + 14) / 2;
  return `<path transform="translate(${left} ${y-10})" d="M5 0C4 2 .8 5 .8 7.3a4.2 4.2 0 0 0 8.4 0C9.2 5 6 2 5 0" fill="#87deff"/>` +
    label(x + 7, y, text, 12, "middle", 500, "#d0f0ff");
}

function hourly(w: Forecast) {
  const values = w.hours.map((h) => h.temperature);
  const mid = (Math.min(...values) + Math.max(...values)) / 2;
  const scale = Math.min(6, 13 / Math.max(1, Math.max(...values) - mid));
  const points = w.hours.map((h, i) => ({
    x: Math.round(20 + ((i + 0.5) * 320) / values.length),
    y: Math.round(220 - (h.temperature - mid) * scale),
  }));
  const line = points.map((p) => p.x + "," + p.y).join(" ");
  return (
    `<polyline points="${line}" fill="none" stroke="#adf1ff" stroke-linejoin="round" stroke-width="2"/>` +
    w.hours
      .map((h, i) => {
        const { x, y } = points[i];
        return (
          label(x, 179, h.label, 13, "middle", 500, "#deedff") +
          `<circle cx="${x}" cy="${y}" r="3.6" fill="#2876be" stroke="white" stroke-width="1.8"/>` +
          label(x, y - 9, temp(h.temperature), 15, "middle", 700) +
          icon(h.sky, x - 16, 246, 32) +
          precipitation(x, 295, h.wet)
        );
      })
      .join("")
  );
}

function daily(w: Forecast) {
  const lo = Math.min(...w.days.map((d) => d.low)),
    hi = Math.max(...w.days.map((d) => d.high));
  const pos = (t: number) =>
    Math.round(181 + (44 * (t - lo)) / Math.max(1, hi - lo));
  return w.days
    .map((d, i) => {
      const y = 188 + 46 * i;
      return (
        icon(d.sky, 20, y - 16, 32) +
        label(58, y + 5, d.label, 13, "start", 600) +
        label(170, y + 5, temp(d.low), 14, "end", 400, "#deedff") +
        `<path d="M181 ${y}H225" stroke="white" stroke-opacity=".22" stroke-width="5" stroke-linecap="round"/><path d="M${pos(d.low)} ${y}H${pos(d.high) + 0.1}" stroke="#8feaff" stroke-width="5" stroke-linecap="round"/>` +
        label(236, y + 5, temp(d.high), 14, "start", 700) +
        precipitation(310, y + 5, d.wet)
      );
    })
    .join("");
}
function backdrop(w: Forecast) {
  const [a, b] = w.night
    ? ["#293764", "#0b1936"]
    : w.sky === "sun" || w.sky === "part"
      ? ["#1780c8", "#124997"]
      : ["#527ab1", "#183864"];
  const name = w.city.length > 23 ? w.city.slice(0, 22) + "…" : w.city;
  return (
    `<defs>
    <linearGradient id="bg" x2=".8" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
    <linearGradient id="cloud" x2=".15" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#c5e1fc"/></linearGradient>
    <linearGradient id="sun" x2="0" y2="1"><stop stop-color="#ffeb8b"/><stop offset="1" stop-color="#ffae32"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="#b3e4ff" stop-opacity=".32"/><stop offset="1" stop-color="#b3e4ff" stop-opacity="0"/></radialGradient>
    </defs><rect width="360" height="320" fill="url(#bg)"/><circle cx="282" cy="74" r="149" fill="url(#glow)"/>
    <rect x="12" y="156" width="336" height="152" rx="18" fill="#001837" fill-opacity=".29"/>` +
    label(
      20,
      32,
      name,
      Math.min(19, Math.floor(316 / name.length)),
      "start",
      700,
    ) +
    label(340, 32, w.time, 14, "end", 500, "#e6f4ff") +
    label(18, 92, temp(w.temperature), 56, "start", 500) +
    icon(w.sky, 242, 34, 100) +
    label(20, 115, w.summary, 16, "start", 600) +
    label(20, 139, details(w), 13, "start", 400, "#e6f4ff")
  );
}

function svg(w: Forecast, view: WeatherView | "both") {
  const panel =
    view === "both"
      ? `<g id="hours">${hourly(w)}</g><g id="days" style="display:none">${daily(w)}</g>`
      : view === "hours"
        ? hourly(w)
        : daily(w);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="960" viewBox="0 0 360 320" font-family="DejaVu Sans,sans-serif">${backdrop(w)}${panel}</svg>`;
}

export function weatherHtml(w: Forecast, view: WeatherView = "hours") {
  return `<style>body{margin:0}svg{display:block;width:100%;height:auto;border-radius:12px}nav{display:flex;gap:6px;padding:7px 0}button{flex:1;padding:8px 0;font-size:13px;border:0;border-radius:12px;color:var(--tg-theme-text-color);background:var(--tg-theme-secondary-bg-color)}button[aria-pressed=true]{background:var(--tg-theme-button-color);color:var(--tg-theme-button-text-color)}</style>${svg(w, "both")}
    <nav><button aria-pressed="true">По часам</button><button aria-pressed="false">3 дня</button></nav>
    <script>const bs=document.querySelectorAll('button');function show(i){bs.forEach((v,j)=>{v.setAttribute('aria-pressed',String(i===j));document.getElementById(['hours','days'][j]).style.display=i===j?'':'none'})}bs.forEach((b,i)=>b.onclick=()=>show(i));show(${view === "hours" ? 0 : 1})</script>`;
}

// No files or shell. Only generated SVG and escaped place names go to the renderer.
export function weatherPng(w: Forecast, view: WeatherView): Promise<Blob> {
  const input = Buffer.from(svg(w, view));
  return new Promise((resolve, reject) => {
    const proc = execFile(
      "ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-frame_size",
        String(input.length),
        "-c:v",
        "librsvg",
        "-i",
        "pipe:0",
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-c:v",
        "png",
        "-f",
        "image2pipe",
        "pipe:1",
      ],
      {
        encoding: "buffer",
        timeout: 4000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (err, out) =>
        err || !out.length
          ? reject(err ?? new Error("Empty forecast image"))
          : resolve(new Blob([new Uint8Array(out)], { type: "image/png" })),
    );
    proc.stdin?.on("error", reject);
    proc.stdin?.end(input);
  });
}
