// GigaFlow site v2: authored landing in 21st.dev spirit (clean dark cards, thin borders,
// inline SVG diagrams — zero upstream raster assets). Generates docs/index.html EN + RU
// from one template. Run: node scripts/site-v2.mjs
import { writeFileSync, unlinkSync, existsSync, mkdirSync } from "node:fs";

const PAGES = "https://timurthenix-glitch.github.io/GigaFlow_Agent";
const REPO = "https://github.com/timurthenix-glitch/GigaFlow_Agent";
const RAW = "https://raw.githubusercontent.com/timurthenix-glitch/GigaFlow_Agent/main";
const MARK = `<svg class="mark" viewBox="0 0 96 96" width="26" height="26" aria-hidden="true"><defs><linearGradient id="gm" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#21A038"/><stop offset=".55" stop-color="#21D4FD"/><stop offset="1" stop-color="#6A5CFF"/></linearGradient></defs><path d="M22 72 L42 26 h15 L37 72 Z" fill="url(#gm)"/><path d="M60 72 L74 40 h15 L75 72 Z" fill="#21A038"/><circle cx="76" cy="26" r="7" fill="#21D4FD"/></svg>`;

const css = `:root{
  color-scheme:dark;
  --bg:#09090b;--card:#101013;--card2:#141418;
  --border:rgba(255,255,255,.08);--border2:rgba(255,255,255,.14);
  --text:#ececee;--muted:#9d9da8;--faint:#63636e;
  --green:#21a038;--cyan:#21d4fd;--violet:#6a5cff;
  --grad:linear-gradient(90deg,#21a038,#21d4fd 55%,#6a5cff);
  --mono:ui-monospace,Menlo,Consolas,monospace;
}
*{margin:0;padding:0;box-sizing:border-box}
html{scroll-behavior:smooth}
body{background:var(--bg);color:var(--text);font:400 23px/1.6 "Geologica",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}
.wrap{max-width:1160px;margin:0 auto;padding:0 28px}
.mono{font-family:var(--mono)}
/* nav */
.nav{position:sticky;top:0;z-index:50;background:rgba(9,9,11,.82);backdrop-filter:blur(12px);border-bottom:1px solid var(--border)}
.nav-in{display:flex;align-items:center;gap:30px;height:74px}
.brand{display:flex;align-items:center;gap:11px;font-family:var(--mono);font-weight:700;letter-spacing:.06em;font-size:18px}
.brand .mark{display:block}
.nav-links{display:flex;align-items:center;gap:26px;margin-left:auto;font-size:17px;color:var(--muted)}
.nav-links a:hover{color:var(--text)}
.nav-gh{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--border2);border-radius:10px;padding:9px 17px;font-size:16px;color:var(--text)}
.lang{font-size:16px;color:var(--muted)}
.lang:hover{color:var(--text)}
/* hero */
.hero{position:relative;overflow:hidden;border-bottom:1px solid var(--border)}
.hero::before{content:"";position:absolute;inset:-40% -20% auto;height:660px;background:
 radial-gradient(740px 330px at 70% 0%,rgba(106,92,255,.13),transparent 65%),
 radial-gradient(660px 310px at 25% 10%,rgba(33,160,56,.10),transparent 60%);pointer-events:none}
.hero-in{position:relative;padding:124px 28px 108px;display:grid;gap:27px}
h1{font-size:clamp(42px,4.7vw,58px);line-height:1.1;font-weight:600;letter-spacing:-.02em;max-width:1090px}
h1 em{font-style:normal;background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:var(--muted);max-width:840px;font-size:23.5px}
.cta{display:flex;gap:14px;flex-wrap:wrap;margin-top:10px}
.btn{display:inline-flex;align-items:center;gap:9px;border-radius:12px;padding:16px 28px;font-size:19px;font-weight:500;cursor:pointer;border:1px solid var(--border2);color:var(--text);background:var(--card)}
.btn:hover{border-color:var(--border2);background:var(--card2)}
.btn.primary{border-color:transparent;background:linear-gradient(var(--card2),var(--card2)) padding-box,var(--grad) border-box}
/* terminal */
.term{margin-top:46px;max-width:1040px;border:1px solid var(--border);border-radius:14px;background:var(--card);overflow:hidden}
.term-bar{display:flex;align-items:center;gap:8px;padding:14px 18px;border-bottom:1px solid var(--border)}
.term-bar i{width:10px;height:10px;border-radius:50%;background:var(--border2)}
.term-bar span{margin-left:auto;font-family:var(--mono);font-size:14px;color:var(--faint)}
.term pre{padding:21px 23px;font-family:var(--mono);font-size:16px;color:#c9d1d9;white-space:pre;overflow-x:auto}
.term .p{color:var(--green)}
.copy{margin-left:12px;border:1px solid var(--border2);background:none;color:var(--muted);border-radius:8px;padding:5px 12px;font-family:var(--mono);font-size:14px;cursor:pointer}
.copy:hover{color:var(--text)}
/* sections */
section{padding:112px 0;border-bottom:1px solid var(--border)}
h2{font-size:clamp(32px,4.4vw,52px);font-weight:600;letter-spacing:-.015em;margin-bottom:17px}
.lead{color:var(--muted);max-width:880px;margin-bottom:52px;font-size:22.5px}
/* cards */
.grid{display:grid;gap:20px}
.g3{grid-template-columns:repeat(3,1fr)}
.g2{grid-template-columns:repeat(2,1fr)}
@media(max-width:900px){.g3,.g2{grid-template-columns:1fr}.nav-links a:not(.keep){display:none}}
.card{border:1px solid var(--border);border-radius:15px;background:var(--card);padding:32px}
.card h3{font-size:21.5px;font-weight:600;margin:17px 0 11px}
.card p{font-size:19.5px;color:var(--muted)}
.card .ic{width:48px;height:48px;border-radius:11px;display:flex;align-items:center;justify-content:center;border:1px solid var(--border);background:var(--card2)}
.card .ic svg{width:22px;height:22px;stroke:var(--cyan);fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
/* memory rows */
.rows{border:1px solid var(--border);border-radius:15px;overflow:hidden}
.row{display:grid;grid-template-columns:230px 1fr;gap:28px;padding:26px 32px;border-bottom:1px solid var(--border);background:var(--card)}
.row:last-child{border-bottom:0}
.row b{font-family:var(--mono);font-size:15px;letter-spacing:.14em;color:var(--text);padding-top:5px}
.row p{font-size:20px;color:var(--muted)}
.row code{font-family:var(--mono);font-size:15.5px;color:var(--faint)}
@media(max-width:760px){.row{grid-template-columns:1fr;gap:8px}}
/* ink block */
.ink{--ink-page:#0b0b0b;--ink-hatch:rgba(255,255,255,.045);--ink-paper:#121212;--ink-card:#181818;--ink-raise:#1e1e1e;--ink-ink:#ececee;--ink-soft:#c9c9c9;--ink-muted:#8d8d8d;--ink-faint:#5d5d5d;--ink-line:#262626;--ink-line2:#363636;--ink-bracket:#444;--ink-inv:#efefef;--ink-inv-ink:#121212;--ink-shadow:0 1px 2px rgba(0,0,0,.4),0 10px 30px -14px rgba(0,0,0,.7);--ink-mono:ui-monospace,Menlo,Consolas,monospace;background:var(--ink-paper);background-image:repeating-linear-gradient(135deg,var(--ink-hatch) 0 1px,transparent 1px 12px);border:1px solid var(--ink-line);border-radius:14px;padding:clamp(22px,3vw,38px);color:var(--ink-ink)}
.ink-bento{display:grid;grid-template-columns:minmax(0,1fr);gap:clamp(20px,2.4vw,28px)}
@media(min-width:860px){.ink-bento{grid-template-columns:repeat(2,minmax(0,1fr))}.ink-wide{grid-column:1/-1}}
.ink-frame{position:relative;display:flex;flex-direction:column}
.ink-frame>.ink-card{flex:1}
.ink-card{background:linear-gradient(180deg,var(--ink-raise),var(--ink-card));border:1px solid var(--ink-line);border-radius:10px;padding:clamp(16px,1.8vw,22px);display:flex;flex-direction:column;gap:22px;transition:border-color .3s,box-shadow .35s}
.ink-card:hover{border-color:var(--ink-line2);box-shadow:var(--ink-shadow)}
.ink-card h3{display:flex;align-items:center;gap:10px;font-size:21px;font-weight:600;letter-spacing:-.01em}
.ink-card p{font-size:18px;line-height:1.55;color:var(--ink-muted);max-width:46ch}
.ink-brand{display:inline-flex;flex:none;color:var(--ink-soft)}
.ink-brand svg{display:block}
.ink-diagram{width:100%;height:auto;overflow:visible;display:block}
.ink-wide-copy{display:grid;grid-template-columns:1fr;gap:18px}
@media(min-width:640px){.ink-wide-copy{grid-template-columns:1fr 1fr}}
.ink-wide-copy>div:last-child{text-align:left}
.ink-c{position:absolute;width:14px;height:14px;border-color:var(--ink-bracket);border-style:solid;border-width:0;pointer-events:none;transition:border-color .3s,transform .35s cubic-bezier(.2,.8,.2,1)}
.ink-tl{top:-7px;left:-7px;border-top-width:1.5px;border-left-width:1.5px}
.ink-tr{top:-7px;right:-7px;border-top-width:1.5px;border-right-width:1.5px}
.ink-bl{bottom:-7px;left:-7px;border-bottom-width:1.5px;border-left-width:1.5px}
.ink-br{bottom:-7px;right:-7px;border-bottom-width:1.5px;border-right-width:1.5px}
.ink-frame:hover>.ink-c{border-color:var(--ink-ink)}
.ink-frame:hover>.ink-tl{transform:translate(-3px,-3px)}
.ink-frame:hover>.ink-tr{transform:translate(3px,-3px)}
.ink-frame:hover>.ink-bl{transform:translate(-3px,3px)}
.ink-frame:hover>.ink-br{transform:translate(3px,3px)}
.ink-flow{stroke:var(--ink-line2);fill:none;stroke-width:1.3;transition:stroke .3s}
.ink-flow.is-on{stroke:var(--ink-ink)}
.ink-dash{stroke-dasharray:3 4;animation:ink-dash 1.2s linear infinite}
.ink-pkt{fill:var(--ink-ink)}
.ink-node{fill:var(--ink-raise);stroke:var(--ink-line2);transition:stroke .3s}
.ink-av{cursor:pointer;transition:transform .35s cubic-bezier(.2,.8,.2,1);transform-box:fill-box;transform-origin:center}
.ink-av:hover{transform:scale(1.15)}
.ink-presence{animation:ink-pulse 2.2s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
.ink-tool{cursor:pointer;transition:transform .3s cubic-bezier(.2,.8,.2,1);transform-box:fill-box;transform-origin:center}
.ink-tool:hover,.ink-tool.is-on{transform:translateY(-2px)}
.ink-tool rect{transition:stroke .3s}
.ink-tool.is-on rect.ink-node{stroke:var(--ink-ink)}
.ink-tool-label{opacity:0;transition:opacity .25s}
.ink-tool.is-on .ink-tool-label{opacity:1}
.ink-chart{cursor:crosshair}
.ink-cursor{opacity:0;transition:opacity .2s}
.ink-chart:hover .ink-cursor{opacity:1}
@keyframes ink-dash{to{stroke-dashoffset:-14}}
@keyframes ink-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(1.35)}}
@media(prefers-reduced-motion:reduce){.ink-dash,.ink-presence{animation:none}.ink-pkt{display:none}}

/* table */
.tbl{width:100%;border-collapse:collapse;border:1px solid var(--border);border-radius:15px;overflow:hidden;font-size:19.5px}
.tbl th{font-family:var(--mono);font-size:14.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--faint);text-align:left;padding:17px 26px;background:var(--card2);border-bottom:1px solid var(--border);font-weight:400}
.tbl td{padding:17px 26px;border-bottom:1px solid var(--border);color:var(--muted)}
.tbl tr:last-child td{border-bottom:0}
.tbl td:first-child{color:var(--text);font-family:var(--mono);font-size:17px}
.tbl .ok{color:var(--green)}
/* steps */
.steps{counter-reset:s;display:grid;gap:16px;max-width:860px}
.steps li{list-style:none;border:1px solid var(--border);border-radius:15px;background:var(--card);padding:24px 30px;font-size:21px;color:var(--muted);display:flex;gap:18px}
.steps li::before{counter-increment:s;content:counter(s,decimal-leading-zero);font-family:var(--mono);color:var(--green);font-size:16px;padding-top:4px}
.code-inline{font-family:var(--mono);font-size:17px;color:#c9d1d9;background:var(--card2);border:1px solid var(--border);border-radius:8px;padding:3px 10px}
.note{margin-top:30px;border:1px solid var(--border);border-radius:15px;background:var(--card);padding:21px 27px;font-size:19px;color:var(--muted)}
.note b{color:var(--text)}
/* footer */
footer{padding:70px 0 80px;color:var(--faint);font-size:17.5px}
.f-in{display:flex;gap:34px;flex-wrap:wrap;align-items:center}
.f-in a{display:inline-flex;align-items:center;gap:8px}
.gh-ic{display:block;flex:none}
.f-in .brand{font-size:16px}
.f-note{margin-top:22px;font-family:var(--mono);font-size:15px;line-height:1.7}
.f-note a{color:var(--muted)}
`;

const icon = (d) => `<span class="ic"><svg viewBox="0 0 24 24"><path d="${d}"/></svg></span>`;

const I = {
  memory: icon("M12 3v18M5 8l7-5 7 5M5 16l7 5 7-5M5 8v8m14-8v8"),
  voice: icon("M12 3v10m0 0a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v4a3 3 0 0 0 3 3Zm6-3a9 9 0 0 1-18 0m9 9v3"),
  club: icon("M17 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1m16-1v-1a4 4 0 0 0-2-3.46M15 4a4 4 0 0 1 0 8m2 8h4v-1a4 4 0 0 0-2-3.46"),
  image: icon("M4 5h16v14H4zM4 15l4-4 4 4m2-2 3-3 3 3M9 9.5a1 1 0 1 0 0-.01"),
  bolt: icon("M13 2 4 14h6l-1 8 9-12h-6l1-8Z"),
  shield: icon("M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3Zm-3 9 2.2 2.2L15.5 10"),
};

function diagram(lang) {
  const ru = lang === "ru";
  const s = ru
    ? {
        c1: "Клуб в Telegram", p1: "Сообщение → мост → агент. У каждого участника свой vault и дневные лимиты.",
        c2: "Ночной rollup", p2: "В 04:00 день сворачивается в карточки и CORE — память едет в каждом промпте.",
        c3: "Модели GigaChat", p3: "2-Pro, 2-Max, 3-Lightning, 3-Ultra — живой каталог, переключение командой /model.",
        c4: "Дневные лимиты", p4: "100 сообщений и 150k токенов на участника в сутки.",
        sync: "синхронизация · ", syncShort: "синк · ", idle: "4 модели", chart: "Сообщения за неделю", limit: "лимит 100", axis: "сообщ./день", unit: "сообщ.",
      }
    : {
        c1: "Club in Telegram", p1: "Message → bridge → agent. Every member gets a private vault and daily limits.",
        c2: "Nightly rollup", p2: "At 04:00 the day folds into cards and CORE — memory rides in every prompt.",
        c3: "GigaChat models", p3: "2-Pro, 2-Max, 3-Lightning, 3-Ultra — a live catalog, switched with /model.",
        c4: "Daily limits", p4: "100 messages and 150k tokens per member per day.",
        sync: "syncing · ", syncShort: "sync · ", idle: "4 models", chart: "Messages per week", limit: "limit 100", axis: "msgs/day", unit: "msgs",
      };
  const mono = 'font-family="var(--ink-mono)"';
  const brackets = `<span class="ink-c ink-tl"></span><span class="ink-c ink-tr"></span><span class="ink-c ink-bl"></span><span class="ink-c ink-br"></span>`;
  const mark = (x, y, w) =>
    `<g transform="translate(${x},${y}) scale(${(w / 96).toFixed(4)})" fill="currentColor"><path d="M22 72 L42 26 h15 L37 72 Z"/><path d="M60 72 L74 40 h15 L75 72 Z"/><circle cx="76" cy="26" r="7"/></g>`;
  const PORTRAITS = [
    { hair: "short", beard: true, glasses: false, skin: "#b9b4ae", hairC: "#2b2a29", shirt: "#3a3a3a", bg: "#d9d6d2" },
    { hair: "long", beard: false, glasses: false, skin: "#d6d0c9", hairC: "#8d7f6c", shirt: "#7b7b7b", bg: "#e6e3df" },
    { hair: "buzz", beard: false, glasses: true, skin: "#a7a19a", hairC: "#3d3c3a", shirt: "#1f1f1f", bg: "#cfcfcf" },
    { hair: "bun", beard: false, glasses: true, skin: "#9a8f84", hairC: "#1e1d1c", shirt: "#5a5a5a", bg: "#dedbd6" },
    { hair: "curly", beard: false, glasses: false, skin: "#7f746a", hairC: "#1a1918", shirt: "#8a8a8a", bg: "#d3d0cb" },
    { hair: "side", beard: true, glasses: true, skin: "#c7c0b8", hairC: "#5b5650", shirt: "#2c2c2c", bg: "#e1ded9" },
  ];
  const portrait = (idx) => {
    const p = PORTRAITS[idx % PORTRAITS.length];
    const id = "inkpt" + idx;
    return `<svg width="22" height="22" viewBox="0 0 64 64"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p.bg}"/><stop offset="1" stop-color="#9d9a96"/></linearGradient></defs>
      <rect width="64" height="64" fill="url(#${id})"/>
      ${p.hair === "long" ? `<path d="M18 30c0-12 6-19 14-19s14 7 14 19v20H18z" fill="${p.hairC}"/>` : ""}
      ${p.hair === "curly" ? [[22, 20], [28, 15], [36, 15], [42, 20], [45, 28], [19, 28]].map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="7" fill="${p.hairC}"/>`).join("") : ""}
      <path d="M8 64c2-12 12-18 24-18s22 6 24 18z" fill="${p.shirt}"/>
      <rect x="27.5" y="36" width="9" height="11" rx="3" fill="${p.skin}"/>
      <path d="M27.5 44c3 2.5 6 2.5 9 0v3h-9z" fill="#000" opacity=".12"/>
      <ellipse cx="32" cy="28" rx="11" ry="13" fill="${p.skin}"/>
      ${p.hair === "short" ? `<path d="M21 25c0-9 5-13 11-13s11 4 11 13c-2-4-6-6-11-6s-9 2-11 6z" fill="${p.hairC}"/>` : ""}
      ${p.hair === "buzz" ? `<path d="M21.5 24c.5-8 5-11.5 10.5-11.5S42 16 42.5 24c-3-3-6.5-4-10.5-4s-7.5 1-10.5 4z" fill="${p.hairC}" opacity=".85"/>` : ""}
      ${p.hair === "bun" ? `<circle cx="32" cy="11" r="6" fill="${p.hairC}"/><path d="M21 26c0-10 5-14 11-14s11 4 11 14c-2-5-6-7.5-11-7.5S23 21 21 26z" fill="${p.hairC}"/>` : ""}
      ${p.hair === "long" ? `<path d="M21 27c0-10 5-15 11-15s11 5 11 15c-3-6-8-8-14-7-3 .5-6 3-8 7z" fill="${p.hairC}"/>` : ""}
      ${p.hair === "side" ? `<path d="M21 26c-1-9 5-14 12-14 6 0 11 4 10 12-4-5-10-6-17-3-2 1-4 3-5 5z" fill="${p.hairC}"/>` : ""}
      ${p.beard ? `<path d="M21.5 30c1 9 5 12 10.5 12s9.5-3 10.5-12c-2 4-5 5-10.5 5s-8.5-1-10.5-5z" fill="${p.hairC}" opacity=".9"/>` : ""}
      <circle cx="27.5" cy="28" r="1.2" fill="#1a1a1a"/><circle cx="36.5" cy="28" r="1.2" fill="#1a1a1a"/>
      ${p.glasses ? `<g fill="none" stroke="#1a1a1a" stroke-width="1.1"><circle cx="27.5" cy="28" r="3.6"/><circle cx="36.5" cy="28" r="3.6"/><path d="M31.1 28h1.8"/></g>` : ""}
      <path d="M29 34.5c1.8 1.2 4.2 1.2 6 0" fill="none" stroke="#1a1a1a" stroke-width="1" stroke-linecap="round" opacity=".7"/>
    </svg>`;
  };
  const glyph = (i) => {
    const g = [
      `<path d="M0 -7 L1.9 -1.9 L7 0 L1.9 1.9 L0 7 L-1.9 1.9 L-7 0 L-1.9 -1.9 Z"/>`,
      `<path d="M-6 -2 L0 -6 L6 -2 L0 2 Z"/><path d="M-6 2 L0 6 L6 2"/>`,
      `<path d="M1 -7 L-5 2 H-1 L-2 7 L5 -2 H1 Z"/>`,
      `<path d="M-6 -4 H6 L2 5 H-2 Z"/><path d="M-6 -4 L-2 0 L0 5 L2 0 L6 -4"/>`,
    ][i % 4];
    return `<g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${g}</g>`;
  };
  const user = (x, y, idx, live) => {
    const dx = x - 104, dy = y - 103, len = Math.hypot(dx, dy) || 1;
    const px = (x + (dx / len) * 9).toFixed(1), py = (y + (dy / len) * 9).toFixed(1);
    return `<g class="ink-av"><svg x="${x - 13}" y="${y - 13}" width="26" height="26" viewBox="0 0 22 22" overflow="visible">
      <defs><clipPath id="inkptc${idx}"><circle cx="11" cy="11" r="11"/></clipPath></defs>
      <g clip-path="url(#inkptc${idx})">${portrait(idx)}</g>
      <circle cx="11" cy="11" r="10.5" fill="none" stroke="var(--ink-paper)" stroke-width="1.5"/>
    </svg>
    <circle cx="${px}" cy="${py}" r="2.6" fill="${live ? "#22c55e" : "var(--ink-faint)"}" stroke="var(--ink-paper)" stroke-width="1.1"${live ? ' class="ink-presence"' : ""}/></g>`;
  };
  const tgLogo = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="currentColor"><path d="M21.9 4.3 18.6 20c-.2 1-.9 1.3-1.8.8l-5-3.7-2.4 2.3c-.3.3-.5.5-1 .5l.4-5.1L18 5.6c.4-.4-.1-.6-.6-.2L6.1 12.3.9 10.6c-1.1-.4-1.1-1.1.2-1.6L20.6 2c.9-.3 1.7.2 1.3 2.3z"/></svg>`;
  const gcLogo = (size, id) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="gcg${id}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#21A038"/><stop offset=".55" stop-color="#21D4FD"/><stop offset="1" stop-color="#6A5CFF"/></linearGradient></defs><rect width="24" height="24" rx="6" fill="url(#gcg${id})"/><text x="12" y="16.8" text-anchor="middle" font-size="14" font-weight="600" font-family="Geologica,system-ui,sans-serif" fill="#fff">G</text></svg>`;
  const team = [[104, 49], [151, 76], [151, 130], [104, 157], [57, 130], [57, 76]];
  const L1 = "M117,100 C196,100 210,93 262,93";
  const L2 = "M117,106 C186,106 206,113 262,113";
  const R1 = "M378,93 C412,93 418,79 450,79";
  const R2 = "M378,113 C412,113 418,127 450,127";
  const tiles = [[66, 46, "P", "2-Pro"], [66, 116, "M", "2-Max"], [234, 46, "L", "3-Lightning"], [234, 116, "U", "3-Ultra"]];
  const tpath = (x, y) => {
    const dir = x < 150 ? -1 : 1;
    return "M" + (150 + dir * 17) + ",75 H" + (150 + dir * 42) + " V" + y + " H" + (x - dir * 15);
  };
  const cw = 300, chh = 126, cpad = 14;
  const vals = [42, 58, 51, 73, 66, 88, 79];
  const cpts = vals.map((v, i) => [cpad + (i / (vals.length - 1)) * (cw - cpad * 2), chh - cpad - (v / 100) * (chh - cpad * 2)]);
  let cline = "";
  cpts.forEach(([x, y], i) => {
    if (i === 0) { cline = "M" + x.toFixed(1) + "," + y.toFixed(1); return; }
    const [px, py] = cpts[i - 1];
    const cx = ((px + x) / 2).toFixed(1);
    cline += "C" + cx + "," + py.toFixed(1) + " " + cx + "," + y.toFixed(1) + " " + x.toFixed(1) + "," + y.toFixed(1);
  });
  const carea = cline + " L" + cpts[cpts.length - 1][0].toFixed(1) + "," + (chh - cpad) + " L" + cpts[0][0].toFixed(1) + "," + (chh - cpad) + " Z";
  const last = cpts[cpts.length - 1];
  return `<div class="ink">
  <div class="ink-sec">
    <div class="ink-bento">
      <div class="ink-frame ink-wide" data-flow>
        ${brackets}
        <div class="ink-card">
          <svg class="ink-diagram" viewBox="20 12 592 182" role="img" aria-label="${s.c1}">
            <defs>
              <radialGradient id="inkGlow" cx="320" cy="103" r="200" gradientUnits="userSpaceOnUse">
                <stop offset="0" stop-color="#1e1e1e"/><stop offset="1" stop-color="#1e1e1e" stop-opacity="0"/>
              </radialGradient>
            </defs>
            <rect x="20" y="12" width="592" height="182" fill="url(#inkGlow)"/>
            <g class="ink-team">
              <rect x="14" y="4" width="180" height="142" fill="transparent"/>
              ${team.map(([x, y]) => `<line x1="${x}" y1="${y}" x2="104" y2="103" stroke="var(--ink-line2)" stroke-dasharray="2 3"/>`).join("")}
              <circle cx="104" cy="103" r="54" fill="none" stroke="rgba(255,255,255,.06)"/>
              <g transform="translate(91,90)">
                <rect width="26" height="26" rx="5" class="ink-node"/>
                <g transform="translate(5,5)" style="color:var(--ink-ink)">${mark(0, 0, 16)}</g>
              </g>
              ${team.map(([x, y], i) => user(x, y, i, i < 5)).join("")}
            </g>
            <path d="${L1}" class="ink-flow" data-side="left"/>
            <path d="${L2}" class="ink-flow ink-dash" data-side="left"/>
            <path d="${R1}" class="ink-flow" data-side="right"/>
            <path d="${R2}" class="ink-flow ink-dash" data-side="right"/>
            <circle class="ink-pkt" r="2.2"><animateMotion dur="2.2s" begin="0s" repeatCount="indefinite" path="${L1}"/></circle>
            <circle class="ink-pkt" r="2.2"><animateMotion dur="2.8s" begin="0.35s" repeatCount="indefinite" path="${L2}"/></circle>
            <circle class="ink-pkt" r="2.2"><animateMotion dur="2.2s" begin="0.7s" repeatCount="indefinite" path="${R1}"/></circle>
            <circle class="ink-pkt" r="2.2"><animateMotion dur="2.8s" begin="1.05s" repeatCount="indefinite" path="${R2}"/></circle>
            <g transform="translate(262,81)">
              <rect x="-4" y="-4" width="124" height="52" rx="8" fill="none" stroke="var(--ink-line)"/>
              <rect width="116" height="44" rx="6" class="ink-node" style="filter:drop-shadow(0 6px 10px rgba(0,0,0,.35))"/>
              <g transform="translate(13,14)" style="color:var(--ink-ink)">${mark(0, 0, 16)}</g>
              <text x="36" y="26" font-size="11" letter-spacing="1.2" font-weight="600" fill="var(--ink-soft)" ${mono}>GIGAFLOW</text>
            </g>
            <g class="ink-stack">
              <g transform="translate(450,36)">
                <g class="ink-sheet">
                  <rect width="138" height="134" rx="3" fill="var(--ink-raise)" stroke="var(--ink-line2)"/>
                  <text x="10" y="18" font-size="9" fill="var(--ink-muted)" ${mono}>CORE.md</text>
                  <rect x="10" y="26" width="64" height="5" rx="1" fill="var(--ink-ink)" opacity=".75"/>
                  <rect x="10" y="35" width="92" height="3" rx="1" fill="var(--ink-line2)"/>
                  <rect x="10" y="41" width="80" height="3" rx="1" fill="var(--ink-line2)"/>
                  ${[24, 34, 20, 38, 30, 42].map((h, j) => `<rect x="${12 + j * 13}" y="${122 - h}" width="8" height="${h}" fill="var(--ink-ink)" opacity="${(0.25 + j * 0.12).toFixed(2)}"/>`).join("")}
                  <path d="M92 94h34M92 102h28M92 110h32" stroke="var(--ink-line2)" stroke-width="2.5"/>
                </g>
              </g>
            </g>
          </svg>
          <div class="ink-wide-copy">
            <div><h3><span class="ink-brand">${tgLogo}</span><span>${s.c1}</span></h3><p>${s.p1}</p></div>
            <div><h3>${s.c2}</h3><p>${s.p2}</p></div>
          </div>
        </div>
      </div>

      <div class="ink-frame" data-tools data-status="${s.sync}" data-idle="${s.idle}">
        ${brackets}
        <div class="ink-card">
          <svg class="ink-diagram" viewBox="0 0 300 176" role="img" aria-label="${s.c3}">
            ${tiles.map(([x, y]) => `<path d="${tpath(x, y)}" class="ink-flow" data-side="tool"/>`).join("")}
            <g transform="translate(133,58)">
              <rect width="34" height="34" rx="7" class="ink-node" style="filter:drop-shadow(0 4px 8px rgba(0,0,0,.35))"/>
              <g transform="translate(7,7)">${gcLogo(20, "hub")}</g>
            </g>
            ${tiles.map(([x, y, letter, label], i) => `<g class="ink-tool" tabindex="0" data-label="${label}">
                <rect x="${x - 15}" y="${y - 15}" width="30" height="30" rx="6" class="ink-node"/>
                <g transform="translate(${x},${y}) scale(1.12)" style="color:var(--ink-ink)">${glyph(i)}</g>
                <text class="ink-tool-label" x="${x}" y="${y < 75 ? y - 24 : y + 38}" text-anchor="middle" font-size="17" fill="var(--ink-soft)" ${mono}>${label}</text>
              </g>`).join("")}
          </svg>
          <div><h3><span class="ink-brand">${gcLogo(20, "c3")}</span><span>${s.c3}</span></h3><p>${s.p3}</p></div>
        </div>
      </div>

      <div class="ink-frame" data-chart>
        ${brackets}
        <div class="ink-card">
          <svg class="ink-diagram ink-chart" viewBox="0 0 300 176" role="img" aria-label="${s.chart}" data-unit="${s.unit}"
            data-x="${cpts.map((p) => p[0].toFixed(1)).join(",")}" data-y="${cpts.map((p) => p[1].toFixed(1)).join(",")}" data-vals="${vals.join(",")}">
            <defs>
              <linearGradient id="inkArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="var(--ink-ink)" stop-opacity=".14"/><stop offset="1" stop-color="var(--ink-ink)" stop-opacity="0"/>
              </linearGradient>
            </defs>
            ${[0.25, 0.5, 0.75].map((g) => `<line x1="14" x2="286" y1="${(chh * g).toFixed(1)}" y2="${(chh * g).toFixed(1)}" stroke="var(--ink-line)"/>`).join("")}
            <path d="${carea}" fill="url(#inkArea)"/>
            <path d="${cline}" fill="none" stroke="var(--ink-ink)" stroke-width="1.5" opacity=".85"/>
            <line x1="14" x2="286" y1="${cpad}" y2="${cpad}" stroke="var(--ink-line2)" stroke-dasharray="3 4"/>
            <text x="14" y="${cpad - 4}" font-size="9" fill="var(--ink-faint)" ${mono}>${s.axis}</text>
            <text x="286" y="${cpad - 4}" text-anchor="end" font-size="9" fill="var(--ink-faint)" ${mono}>${s.limit}</text>
            <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.2" fill="var(--ink-raise)" stroke="var(--ink-ink)" stroke-width="1.5"/>
            <g class="ink-cursor">
              <line class="ink-cur-line" x1="${last[0].toFixed(1)}" x2="${last[0].toFixed(1)}" y1="8" y2="${chh - cpad}" stroke="var(--ink-ink)" stroke-opacity=".35"/>
              <circle class="ink-cur-dot" cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.4" fill="var(--ink-raise)" stroke="var(--ink-ink)" stroke-width="1.5"/>
              <g class="ink-cur-label" transform="translate(${last[0].toFixed(1)},${(last[1] - 12).toFixed(1)})">
                <rect x="-30" y="-11" width="60" height="15" rx="2" fill="var(--ink-inv)"/>
                <text x="0" y="-1" text-anchor="middle" font-size="9" fill="var(--ink-inv-ink)" ${mono}>${vals[vals.length - 1]} ${s.unit}</text>
              </g>
            </g>
          </svg>
          <div><h3>${s.c4}</h3><p>${s.p4}</p></div>
        </div>
      </div>
    </div>
  </div>
</div>`;
}
function page(lang) {
  const ru = lang === "ru";
  // EN живёт в /en/, RU в /ru/; корень — языковой гейт. Ассеты у обеих на уровень выше.
  const A = "../";
  const other = ru ? "../en/" : "../ru/";
  const GH = `<svg class="gh-ic" viewBox="0 0 16 16" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>`;
  const t = ru ? {
    nav: ["Возможности", "Память", "Клуб", "Установка"],
    badge: "портфолио-проект · работает на GigaChat",
    h1: 'Личный ИИ-ассистент в Telegram,<br>на моделях <em>GigaChat</em>',
    sub: "Голосовые, фото и пересланные посты становятся markdown-карточками в твоём Obsidian-хранилище. Клуб на один общий ключ: у каждого своя память и дневные лимиты. Всё — на своём VPS.",
    cta1: "Установить за 5 минут", cta2: "Код на GitHub",
    k_feat: "возможности", h_feat: "Всё, что умеет Гига",
    lead_feat: "Полный набор апстрима плюс клубный режим и глубокая интеграция GigaChat — перевод форматов живёт в одном модуле, агент разницы не замечает.",
    cards: [
      [I.memory, "Память-хранилище", "Каждый день — дословный лог; ночью сворачивается в карточки. Открывается в Obsidian."],
      [I.voice, "Голос и фото", "Голосовые расшифровывает сама модель GigaChat (audio-attachments), фото — тем же ключом, без Deepgram."],
      [I.club, "Клуб на один ключ", "Один бот на компанию: у каждого своя память users/<id>, лимиты 100 сообщ / 150k токенов в день."],
      [I.image, "Генерация картинок", "Встроенная text2image: попроси «нарисуй» — вернётся PNG прямо в чат."],
      [I.bolt, "Инструменты и напоминания", "Задачи, cron-напоминания, поиск по памяти, веб-поиск — всё из чата."],
      [I.shield, "Всё на своём сервере", "Long-poll без домена и вебхуков; ключи и память не покидают твой VPS."],
    ],
    k_mem: "память", h_mem: "Дерево памяти",
    lead_mem: "День → неделя → месяц → год: сырой лог каждую ночь сворачивается в карточки и короткий CORE, который ездит в каждом промпте.",
    rows: [
      ["LEAVES", "Дословный транскрипт дня, включая ответы Гиги. Ничего не пересказывается на входе.", "daily/YYYY-MM-DD.md"],
      ["BRANCHES", "Выжимки складываются вверх каждую ночь в 04:00: день → неделя → месяц → год. Меняющиеся факты переписываются, а не копятся.", "summaries/ · weekly/ · monthly/ · yearly/"],
      ["TRUNK", "Сжатый профиль до 3600 знаков в каждом промпте + типизированные карточки: контакты, проекты, решения, идеи.", "CORE.md · cards/"],
      ["SEARCH", "BM25 на встроенном SQLite плюс переранжирование по графу связей; один ключ включает векторный гибрид.", "memory_search"],
    ],
    k_how: "как это работает", h_how: "Никаких доменов и посредников",
    lead_how: "Мост long-poll'ит Telegram, поэтому хватит любого дешёвого VPS. Приходящее складывается в память и расписание — всё на твоей машине.",
    k_club: "клубный режим", h_club: "Один бот — на всю команду",
    lead_club: "Физлицам GigaChat выдаёт один поток генерации: очередь встроена в провайдер, а каждый пользователь клуба живёт в своём пространстве.",
    club: [
      ["Своя память", "vault/users/<id>: личный CORE, дневники и карточки. Чужие диалоги не видны."],
      ["Дневные лимиты", "100 сообщений и 150k токенов на человека в сутки; владелец — без лимитов. Цифры меняются в .env."],
      ["Shell только владельцу", "Bash-инструмент на реальной ФС — по умолчанию разрешён лишь первому ID из allowlist."],
    ],
    k_giga: "модели", h_giga: "Каталог GigaChat",
    lead_giga: "Живой список тянется с API; переключение — кнопкой /model в Telegram. Freemium физлиц: 365 млн токенов на 12 месяцев.",
    th: ["Модель", "Характер", "Контекст", "Вход"],
    models: [
      ["GigaChat-3-Lightning", "быстрая, повседневная", "128k", "текст"],
      ["GigaChat-2-Pro", "инструкции, код — дефолт", "128k", "текст · фото · аудио"],
      ["GigaChat-2-Max", "сложные творческие задачи", "128k", "текст · фото · аудио"],
      ["GigaChat-3-Ultra", "freemium-флагман", "128k", "текст"],
    ],
    k_install: "установка", h_install: "Подъём за пять минут",
    steps: [
      "Получи ключ в <a class='code-inline' href='#'>Studio → Настройки API → Получить ключ</a> и токен бота у @BotFather.",
      "На чистом Ubuntu-VPS выполни команду справа — инсталлер поставит Node 24, сертификат НУЦ Минцифры и systemd-юниты.",
      "Напиши боту в Telegram: он подхватит твой ID, сеет личную память — и Гига отвечает.",
    ],
    env: "…в .env останется: MODEL_PROVIDER=gigachat · GIGACHAT_API_KEY · лимиты клуба · NODE_EXTRA_CA_CERTS",
    k_sec: "безопасность", h_sec: "Fail-closed с обеих сторон",
    sec_p: "Незнакомый Telegram-ID дропается до любого вызова модели. Исходящие проходят сканер секретов. Телеметрия апстрима выключена по умолчанию.",
    f_note: "Учебный проект для портфолио. Не аффилирован со Сбером; GigaChat — товарный знак ПАО Сбербанк. Апстрим: <a href='https://github.com/smixs/iva-agent'>iva-agent</a> (MIT), фреймворк eve.",
  } : {
    nav: ["Features", "Memory", "Club", "Install"],
    badge: "portfolio project · runs on GigaChat",
    h1: 'A personal AI assistant in Telegram,<br>on <em>GigaChat</em> models',
    sub: "Voice notes, photos and forwarded posts become markdown cards in your own Obsidian vault. One shared key serves the whole club: each member gets private memory and daily limits. Everything on your VPS.",
    cta1: "Install in 5 minutes", cta2: "Source on GitHub",
    k_feat: "features", h_feat: "What Giga does",
    lead_feat: "The full upstream toolkit plus club mode and a deep GigaChat integration — the wire-format translation lives in one module; the agent never notices.",
    cards: [
      [I.memory, "Vault memory", "Each day lands as a word-for-word log; nights fold it into cards. Opens in Obsidian."],
      [I.voice, "Voice and photos", "GigaChat itself transcribes voice notes (audio attachments); photos use the same key — no Deepgram bill."],
      [I.club, "Club on one key", "One bot for the whole crew: private vaults users/<id>, limits of 100 messages / 150k tokens a day."],
      [I.image, "Image generation", "Built-in text2image: ask it to draw — a PNG lands right in the chat."],
      [I.bolt, "Tools and reminders", "Tasks, cron reminders, memory search, web search — all from the chat."],
      [I.shield, "Self-hosted", "Long-poll, no domain, no webhooks; keys and memory never leave your VPS."],
    ],
    k_mem: "memory", h_mem: "The memory tree",
    lead_mem: "Day → week → month → year: the raw log is folded nightly into cards and a short CORE that rides in every prompt.",
    rows: [
      ["LEAVES", "The word-for-word transcript of each day, Giga's replies included. Nothing is paraphrased on arrival.", "daily/YYYY-MM-DD.md"],
      ["BRANCHES", "Summaries fold upward every night at 04:00: day → week → month → year. Facts that change get rewritten, not piled up.", "summaries/ · weekly/ · monthly/ · yearly/"],
      ["TRUNK", "A distilled profile under 3,600 characters that rides in every prompt, plus typed cards: contacts, projects, decisions, ideas.", "CORE.md · cards/"],
      ["SEARCH", "BM25 on Node's built-in SQLite plus a link-graph rerank; one key turns on the vector hybrid.", "memory_search"],
    ],
    k_how: "how it works", h_how: "No domain, no middleman",
    lead_how: "The bridge long-polls Telegram, so any cheap VPS is enough. Incoming becomes memory and schedule — everything on your box.",
    k_club: "club mode", h_club: "One bot for the whole crew",
    lead_club: "Individual GigaChat accounts get a single generation stream: the queue lives inside the provider, and every club member stays in their own space.",
    club: [
      ["Private memory", "vault/users/<id>: personal CORE, dailies and cards. Other members' dialogs are invisible."],
      ["Daily limits", "100 messages and 150k tokens per person per day; the owner is unlimited. Numbers live in .env."],
      ["Shell for the owner", "The bash tool runs on the real filesystem — by default only the first allowlist ID may call it."],
    ],
    k_giga: "models", h_giga: "The GigaChat catalog",
    lead_giga: "The live list is fetched from the API; switching is one /model button in Telegram. Freemium for individuals: 365M tokens for 12 months.",
    th: ["Model", "Character", "Context", "Input"],
    models: [
      ["GigaChat-3-Lightning", "fast, everyday", "128k", "text"],
      ["GigaChat-2-Pro", "instructions, code — default", "128k", "text · photo · audio"],
      ["GigaChat-2-Max", "hard creative tasks", "128k", "text · photo · audio"],
      ["GigaChat-3-Ultra", "freemium flagship", "128k", "text"],
    ],
    k_install: "install", h_install: "Up in five minutes",
    steps: [
      "Get the key in <a class='code-inline' href='#'>Studio → API settings → Get key</a> and a bot token from @BotFather.",
      "On a fresh Ubuntu VPS run the command on the right — the installer brings Node 24, the Russian trusted root CA and systemd units.",
      "Message the bot on Telegram: it picks up your ID, seeds your private memory — and Giga answers.",
    ],
    env: "…left in .env: MODEL_PROVIDER=gigachat · GIGACHAT_API_KEY · club limits · NODE_EXTRA_CA_CERTS",
    k_sec: "security", h_sec: "Fail-closed on both sides",
    sec_p: "An unknown Telegram ID is dropped before any model call. Outbound traffic passes a secret scanner. Upstream telemetry is off by default.",
    f_note: "Portfolio learning project. Not affiliated with Sber; GigaChat is a trademark of Sberbank PJSC. Upstream: <a href='https://github.com/smixs/iva-agent'>iva-agent</a> (MIT), eve framework.",
  };

  const curl = `curl -fsSL ${RAW}/install.sh | bash`;
  const navLinks = t.nav
    .map((n, i) => `<a href="#${["features", "memory", "club", "install"][i]}">${n}</a>`)
    .join("");
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${ru ? "Гига (GigaFlow) — личный ИИ-ассистент в Telegram на GigaChat" : "Giga (GigaFlow) — personal AI assistant in Telegram on GigaChat"}</title>
<meta name="description" content="${t.sub}">
<meta property="og:title" content="GigaFlow">
<meta property="og:description" content="${t.sub}">
<meta property="og:image" content="${PAGES}/brand/og-dark.png">
<link rel="icon" type="image/svg+xml" href="${A}favicon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="${A}favicon-32.png">
<link rel="apple-touch-icon" href="${A}apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geologica:wght@300;400;500;600&display=swap" rel="stylesheet">
<style>${css}</style>
</head>
<body>
<header class="nav"><div class="wrap nav-in">
  <a class="brand" href="#">${MARK}<span>GIGAFLOW</span></a>
  <nav class="nav-links">${navLinks}<a class="lang keep" href="${other}" onclick="try{localStorage.setItem('gf-lang','${ru ? "en" : "ru"}')}catch(e){}">${ru ? "EN" : "RU"}</a><a class="nav-gh keep" href="${REPO}" target="_blank" rel="noopener">${GH}GitHub</a></nav>
</div></header>

<main>
<section class="hero" style="border-bottom:1px solid var(--border)"><div class="wrap hero-in">
  <h1>${t.h1}</h1>
  <p class="sub">${t.sub}</p>
  <div class="cta"><a class="btn primary" href="#install">${t.cta1}</a><a class="btn" href="${REPO}" target="_blank" rel="noopener">${GH}${t.cta2}</a></div>
  <div class="term"><div class="term-bar"><i></i><i></i><i></i><span>bash</span><button class="copy" data-copy="${curl}">copy</button></div><pre><span class="p">$</span> ${curl}</pre></div>
</div></section>

<section id="features"><div class="wrap">
<h2>${t.h_feat}</h2><p class="lead">${t.lead_feat}</p>
  <div class="grid g3">${t.cards.map(([ic, h, p]) => `<div class="card">${ic}<h3>${h}</h3><p>${p}</p></div>`).join("")}</div>
</div></section>

<section id="memory"><div class="wrap">
<h2>${t.h_mem}</h2><p class="lead">${t.lead_mem}</p>
  <div class="rows">${t.rows.map(([b, p, c]) => `<div class="row"><b>${b}</b><div><p>${p}</p><code>${c}</code></div></div>`).join("")}</div>
</div></section>

<section id="how"><div class="wrap">
<h2>${t.h_how}</h2><p class="lead">${t.lead_how}</p>
  ${diagram(lang)}
</div></section>

<section id="club"><div class="wrap">
<h2>${t.h_club}</h2><p class="lead">${t.lead_club}</p>
  <div class="grid g3">${t.club.map(([h, p]) => `<div class="card"><h3>${h}</h3><p>${p}</p></div>`).join("")}</div>
</div></section>

<section id="models"><div class="wrap">
<h2>${t.h_giga}</h2><p class="lead">${t.lead_giga}</p>
  <table class="tbl"><thead><tr>${t.th.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
  <tbody>${t.models.map((m) => `<tr>${m.map((c, i) => `<td${i === 0 ? "" : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>
</div></section>

<section id="install"><div class="wrap">
<h2>${t.h_install}</h2><p class="lead"></p>
  <ol class="steps">${t.steps.map((s) => `<li><span>${s}</span></li>`).join("")}</ol>
  <div class="note mono">${t.env}</div>
</div></section>

<section id="security"><div class="wrap">
<h2>${t.h_sec}</h2><p class="lead" style="margin-bottom:0">${t.sec_p}</p>
</div></section>
</main>

<footer><div class="wrap">
  <div class="f-in"><a class="brand" href="#">${MARK}<span>GIGAFLOW</span></a><a href="${REPO}" target="_blank" rel="noopener">${GH}GitHub</a><a href="#install">${t.k_install}</a><a class="lang" href="${other}" onclick="try{localStorage.setItem('gf-lang','${ru ? "en" : "ru"}')}catch(e){}">${ru ? "EN" : "RU"}</a></div>
  <p class="f-note">${t.f_note}</p>
</div></footer>
<script>document.querySelectorAll(".copy").forEach(b=>b.addEventListener("click",()=>{navigator.clipboard.writeText(b.dataset.copy).then(()=>{b.textContent="copied";setTimeout(()=>b.textContent="copy",1500)})}));
(function(){
  var rm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.querySelectorAll("[data-flow]").forEach(function(card){
    function side(s, on){
      card.querySelectorAll(".ink-flow[data-side='" + s + "']").forEach(function(el){ el.classList.toggle("is-on", on); });
    }
    var team = card.querySelector(".ink-team"), stack = card.querySelector(".ink-stack");
    if(team){ team.addEventListener("mouseenter", function(){ side("left", true); }); team.addEventListener("mouseleave", function(){ side("left", false); }); }
    if(stack){ stack.addEventListener("mouseenter", function(){ side("right", true); }); stack.addEventListener("mouseleave", function(){ side("right", false); }); }
  });
  document.querySelectorAll("[data-tools]").forEach(function(card){
    var tools = Array.prototype.slice.call(card.querySelectorAll(".ink-tool"));
    if(!tools.length) return;
    var status = card.querySelector(".ink-status");
    var idle = card.getAttribute("data-idle") || "";
    var sync = card.getAttribute("data-status") || "";
    var cur = 0, timer = null;
    function act(i){
      tools.forEach(function(t, k){ t.classList.toggle("is-on", k === i); });
      if(status) status.textContent = i < 0 ? idle : sync + (tools[i].getAttribute("data-label") || "");
    }
    function start(){ if(rm) return; clearInterval(timer); timer = setInterval(function(){ act((cur + 1) % tools.length); }, 1700); }
    tools.forEach(function(t, i){
      t.addEventListener("mouseenter", function(){ clearInterval(timer); act(i); });
      t.addEventListener("mouseleave", function(){ act(-1); start(); });
    });
    if(rm){ act(-1); } else { act(0); start(); }
  });
  document.querySelectorAll("[data-chart]").forEach(function(card){
    var svg = card.querySelector(".ink-chart");
    if(!svg || !svg.dataset.x) return;
    var xs = svg.dataset.x.split(",").map(Number), ys = svg.dataset.y.split(",").map(Number), vs = svg.dataset.vals.split(",");
    var line = svg.querySelector(".ink-cur-line"), dot = svg.querySelector(".ink-cur-dot"), label = svg.querySelector(".ink-cur-label");
    var txt = label && label.querySelector("text");
    if(!line || !dot || !label) return;
    function move(e){
      var r = svg.getBoundingClientRect();
      var x = ((e.clientX - r.left) / r.width) * 300;
      var best = 0;
      for(var i = 1; i < xs.length; i++) if(Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
      line.setAttribute("x1", xs[best]); line.setAttribute("x2", xs[best]);
      dot.setAttribute("cx", xs[best]); dot.setAttribute("cy", ys[best]);
      label.setAttribute("transform", "translate(" + Math.min(Math.max(xs[best], 40), 260) + "," + (ys[best] > 34 ? ys[best] - 12 : ys[best] + 22) + ")");
      if(txt) txt.textContent = vs[best] + " " + (svg.dataset.unit || "");
    }
    if(!rm) svg.addEventListener("pointermove", move);
  });
})();
</script>
</body>
</html>`;
}

mkdirSync("docs/en", { recursive: true });
writeFileSync("docs/en/index.html", page("en"));
writeFileSync("docs/ru/index.html", page("ru"));

// Корень — языковой гейт: сохранённый выбор сильнее, иначе по языку браузера
// (ru* → русская версия). Без JS — EN по умолчанию. Никакой геометрии на сервере:
// Pages статический.
writeFileSync(
  "docs/index.html",
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>GigaFlow</title>
<link rel="icon" type="image/svg+xml" href="favicon.svg">
<script>
(function () {
  var saved = null;
  try { saved = localStorage.getItem("gf-lang"); } catch (e) {}
  var nav = (navigator.language || "").toLowerCase();
  var ru = saved ? saved === "ru" : nav.indexOf("ru") === 0 || nav.indexOf("be") === 0 || nav.indexOf("uk") === 0;
  location.replace(ru ? "ru/" : "en/");
})();
</script>
<noscript><meta http-equiv="refresh" content="0;url=en/"></noscript>
</head>
<body style="background:#09090b;color:#9d9da8;font:14px/1.6 ui-monospace,Menlo,monospace;display:grid;place-items:center;min-height:100vh">
<p>EN: <a style="color:#ececee" href="en/">english</a> · RU: <a style="color:#ececee" href="ru/">русский</a></p>
</body>
</html>
`,
);
// Прежняя EN-страница в корне больше не нужна — переехала в /en/.
if (existsSync("docs/en")) try { unlinkSync("docs/en/.gitkeep"); } catch {}
console.log("site v2 written: docs/index.html (gate), docs/en/index.html, docs/ru/index.html");
// Оставшиеся апстримовые webp больше нигде не используются сайтом — сносим.
for (const f of [
  "docs/iva-hero.webp", "docs/iva-memory-tree.webp", "docs/iva-flow.webp",
  "docs/iva-use-cases.webp", "docs/iva-menu.webp", "docs/iva-userbot.webp",
  "docs/iva-security-gate.webp", "docs/iva-og.jpg",
  "assets/iva-flow.webp", "assets/iva-memory-tree.webp", "assets/iva-security-gate.webp",
  "assets/iva-use-cases.webp", "assets/iva-userbot.webp",
])
  if (existsSync(f)) {
    unlinkSync(f);
    console.log("removed:", f);
  }
console.log("site v2 written: docs/index.html, docs/ru/index.html");
