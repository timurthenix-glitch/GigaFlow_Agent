# Память проекта GigaFlow (обновлено 21.12.2026)

## Что за проект

- GigaFlow — Telegram-ИИ-ассистент на форке `iva-agent`; основной провайдер — GigaChat (`GigaChat-2-Pro`, помощник `GigaChat-2`), работает на личном VPS.
- Исходники: `D:\Projects\ForSbers\GigaFlow_Server` — основная dev-копия (git, remote `timurthenix-glitch/GigaFlow_Agent`, ветка `main`). `GigaFlow_Agent` — локальная синхронизированная копия с `.env` и данными, после изменений подтягивать ff-only и `npm run build:core`. `iva-agent` — апстрим.
- Прод: `root@48.103.239.38` (ключ `%USERPROFILE%\.ssh\gigaflow\id_rsa`), приложение `/home/iva/iva`, пользователь `iva`, `.env` в `/home/iva/iva/.env`, данные в `data/`, Vault в `vault/`.
- Сервисы (systemd --user, `XDG_RUNTIME_DIR=/run/user/1001`): `iva.service` (eve start на 127.0.0.1:8723), `iva-telegram-poll.service` (Telegram-мост), `iva-plugin-...-trace-viewer.service`. Таймеры `iva-brain.timer`, `iva-update-check.timer`.
- Прод-`.env` читается при старте: после правки `.env` перезапускать оба сервиса. Бэкапы прод-исходников и `.env`: `/home/iva/deploy-backups/`.

## Деплой (проверенный порядок)

1. Изменения — в `GigaFlow_Server`, затем коммит и `git push origin main` (remote — `timurthenix-glitch/GigaFlow_Agent`).
2. На VPS: `runuser -u iva -- bash -lc 'cd ~/iva && git fetch origin main -q && git reset --hard origin/main -q && npm run build'` (при изменениях `package.json`/lock — сначала `npm ci --no-audit --no-fund`). Сборка: `.output/server/index.mjs` — тонкая обёртка, код читается из исходников; успех = `[iva-core] build ready`.
3. `runuser -u iva -- env XDG_RUNTIME_DIR=/run/user/1001 systemctl --user restart iva.service iva-telegram-poll.service`, проверить `is-active`, `curl -fsS http://127.0.0.1:8723/` = 200 и journal.
4. Прод не всегда совпадал с origin/main по документации/лендингу; перед первым reset сделали бэкап. Сейчас HEAD прода = `db45f88a` (плюс коммит с этим MEMORY.md).
5. Для локального e2e на Windows `fs-atomic.ts` падает на fsync каталога (EPERM) — временно подменять/пропускать fsync только для теста и откатывать; в коммит не тащить. Локальные пробы GigaChat: `NODE_TLS_REJECT_UNAUTHORIZED=0`, ключи из `GigaFlow_Agent/.env`; на проде обязателен `NODE_EXTRA_CA_CERTS=/home/iva/iva/certs/russian_trusted_root_ca_pem.crt`.

## Доступы, лимиты и пользователи

- `TELEGRAM_ALLOWED_USER_IDS=1727165608,7743871052,619441096`. Кто не в allowlist — мост отбрасывает ещё до модели (в логе `drop update ... terminal ingress policy`, в trace `bridge dropped`), это не лимиты.
- Владелец — первый ID allowlist (1727165608) — без лимитов автоматически. `USER_QUOTA_EXEMPT_IDS=7743871052,619441096` — эти тоже без лимитов. `619441096` = @UniC1703 (Daniil) — добавлен 21.12.2026, ему пока безлимит по просьбе владельца. `7743871052` был exempt раньше.
- `USER_DAILY_MESSAGE_LIMIT=100`, `USER_DAILY_TOKEN_LIMIT=150000` — дневные лимиты на каждого обычного (не-exempt) пользователя, чтобы общих токенов хватало на месяц. Exempt-пользователи их не расходуют.
- После добавления друга в allowlist старые отброшенные сообщения не восстанавливаются — ему надо написать боту заново.

## Что уже починено и задеплоено (21.12.2026)

- **Подпись к фото / OCR.** GigaChat-2-Pro с attachment в одном сообщении игнорировал подпись и отвечал описанием фото. Для GigaChat `chatModelSeesImages` теперь всегда false (`agent/vision.ts`): картинка идёт через `describeImage` (текстовое описание vision-моделью), затем основной чат отвечает на подпись. Пробник цвета понимает «красный». В GigaChat-шим добавлены правила про подпись, проверку ссылок и 404.
- **Битые GitHub-ссылки.** `agent/lib/github-repo-suggest.ts`: при 404 на `github.com/<owner>/<repo>` `web_fetch` ищет через GitHub Search API репозиторий с тем же именем и похожим владельцем (лечит OCR-путаницу 0/o, 1/l) и добавляет подсказку в ошибку. Подтверждённый инструментом репозиторий из истории подставляется в последнюю реплику GigaChat при просьбах о ссылке. Пример: `x4rto0o/dotwave` вместо ошибочных `x4rt00`, `x4rtooo`.
- **Просмотр видео TikTok/YouTube.** `agent/lib/video-watch.ts`, подключён в `agent/tools/web_fetch.ts` для `isVideoUrl`. `yt-dlp` (на проде `/home/iva/.local/bin/yt-dlp`, установлен через `uv tool install yt-dlp`; в коде fallback на `uvx`) тянет метаданные и видео; `ffmpeg` делает раскадровку (12 кадров, tile 4x4, ширина 360) и ogg/opus-звук; `describeImage` читает кадры; `transcribe` расшифровывает звук, при сбое Deepgram — fallback на `transcribeGigachat`. Формат видео — предпочтительно H.264 540p (`best[ext=mp4][vcodec^=h264]...`), а не HEVC 1080p: HEVC на дешёвом VPS декодируется ~42 с, H.264 ~5 с. Лимит длительности 300 с; результат кэшируется в памяти 30 мин (до 16 записей), разбор сериализован (очередь 1), временные файлы удаляются. Замер на ролике `https://www.tiktok.com/t/ZT5tp8SuQ/` (86 с): первый раз ~24 с, повторно 0 мс, ~4.6 МБ трафика; в отчёте есть расшифровка, кадры и `github.com/janestreet/agent_skills` (Socratic Tutor, автор magerdev1).
- **Карточка выбора вариантов.** После обсуждения на фразу «давай предложи варианты» / «какие есть варианты» бот шлёт rich-карточку: заголовок, 2–4 варианта (жирное название + строка сути), вопрос и по кнопке `<tg-button type="callback_data">` на вариант; нажатие присылает название как следующее сообщение. Инструкция: `agent/instructions/07-choice.md`, пример в `agent/skills/rich-replies/SKILL.md`, в GigaChat-шим добавлена подсказка в последнюю реплику для личных чатов. `tg-widget` (sendWidget) сейчас недоступен: Telegram отвечает `INPUT_MEDIA_WIDGET_NOT_ALLOWED`, поэтому выбор сделан нативными rich-кнопками.
- Коммиты: `1dedd99a` (подпись+ссылки), `24182299` (video-watch), `056be199`/`41119ec4` (оптимизация видео), `db45f88a` (карточка выбора).

## Дневник питания — Telegram Mini App (21.12.2026)

- **Что это.** «GigaFlow · Питание» — Telegram Mini App в боте: онбординг (пол, возраст, рост, вес, цель, активность, целевой вес необязателен), норма по Миффлину — Сан Жеору (похудение −15% и не ниже 1200/1500 ккал, поддержание = TDEE, набор +10%), дневник по приёмам пищи и дням, прогресс за 14 дней, профиль с формулой. Код: `services/calorie-miniapp/` (backend на Node 24 TS без сборки + SPA без сборщика); подробности в `services/calorie-miniapp/README.md`.
- **Прод-адрес:** `https://gigaflow.48.103.239.38.nip.io/miniapp/` — HTTPS Let's Encrypt для `gigaflow.48.103.239.38.nip.io` и `48.103.239.38.nip.io`, сертификат `/etc/letsencrypt/live/gigaflow-miniapp/`. nginx `/miniapp/` проксирует на `127.0.0.1:8731`. Домен бесплатный `nip.io` (DNS → IP VPS); лучше привязать свой домен.
- **Сервис:** systemd --user `iva-miniapp.service` (юнит в `services/calorie-miniapp/deploy/iva-miniapp.service`), `/home/iva/.config/systemd/user/iva-miniapp.service`, порт 8731, env из `/home/iva/iva/.env`. Данные — `data/calorie-miniapp/users/<telegram_id>.json` (gitignored). После правки `.env` перезапускать `iva-miniapp.service` тоже.
- **Авторизация и доступ:** `X-Telegram-Init-Data` (или `Authorization: tma …`) → HMAC-SHA256 `WebAppData` с `TELEGRAM_BOT_TOKEN`, срок 24 ч, затем `TELEGRAM_ALLOWED_USER_IDS` (сейчас три ID allowlist). Вне Telegram приложение показывает «Откройте через Telegram».
- **Фото:** `POST /miniapp/api/recognize` → `recognizeFood` в `lib/vision.ts`, GigaChat (`GIGACHAT_VISION_MODEL` или `GIGACHAT_MODEL` = `GigaChat-2-Pro`), модель просят вернуть JSON с блюдом/компонентами/порцией/КБЖУ; сервер нормализует и сам суммирует компоненты, фото не сохраняется. Запросы сериализованы, таймаут 95 с, лимит 15 фото/час на пользователя, JPEG/PNG до 6 МБ (клиент сжимает до 1280 px).
- **Штрихкоды:** `lib/products.ts` — сначала свой сохранённый продукт пользователя, затем Open Food Facts `GET https://world.openfoodfacts.org/api/v2/product/<code>.json` (КБЖУ; поиск OFF требует аккаунта и отдаёт 503, поэтому только прямой product-запрос), затем `barcode-list.ru` (только название; пауза 10 с между запросами). Если КБЖУ нет — форма ручного ввода с упаковки, `POST /api/products/custom` запоминает продукт для этого штрихкода. Кэш в памяти процесса.
- **Бот:** постоянная кнопка Mini App «Калории» рядом с полем ввода установлена через `setChatMenuButton` (`type: web_app`, URL приложения) скриптом `services/calorie-miniapp/scripts/set-menu-button.mjs`. В `agent/skills/calorie-diary/SKILL.md` — инструкция ассистенту направлять запросы про калории/дневник в мини-апп и давать кнопку `<tg-button type="web_app">`.
- **HTTPS/certbot:** старый сертификат `gigaflow-ip` истёк 20.12.2026 и не продлевался — `/opt/gigaflow/certbot/bin/certbot` исчез; `certbot` установлен через apt (`/usr/bin/certbot`), `gigaflow-certbot.service` переведён на `certbot renew` с deploy-hook `nginx-reload-gigaflow`; новый сертификат `gigaflow-miniapp` продлевается тем же таймером. Бэкапы nginx/юнитов — в `/home/iva/deploy-backups/`.
- **Проверка:** 46 тестов `node --test services/calorie-miniapp/lib/*.test.ts` (КБЖУ, initData, стор, продукты, vision-парсер, HTTP-интеграция с allowlist/дневником/лимитом/статикой). Локальный Playwright-e2e на 390×844 прошёл онбординг, ручное добавление, штрихкод, фото, прогресс, профиль, редактирование/удаление и тёмную тему без ошибок консоли; скриншоты — `D:\Projects\ForSbers\artifacts\calorie-miniapp\screens` (вне git). Реальные пробы: сыр `4607004893568` = 325 ккал (OFF), фото борща распознано GigaChat за ~3–4 с.
- **Деплой (21.12.2026):** коммиты `663aa38e` (мини-апп) и `0c0a2db1` (повтор загрузки фото в GigaChat после редкого HTTP 500 от `/files`). На VPS `npm run build` → `[iva-core] build ready` (25 skills), `iva-miniapp.service` active, `iva.service` перезапущен. Бэкап прод-конфигов: `/home/iva/deploy-backups/20261221-163806`. UFW ранее разрешал только OpenSSH — открыты `80/tcp` и `443/tcp`; без этого внешний HTTPS не работал. Сертификат `gigaflow-miniapp` выдан 21.12.2026, истекает 21.03.2027, продление — обновлённый `gigaflow-certbot.service` + timer.
- **Проверка прода:** публичный `https://gigaflow.48.103.239.38.nip.io/miniapp/api/health` → 200; браузерный Playwright с реальным `initData` загрузил онбординг с HTTPS (шрифты загружены, ошибок консоли 0); API-smoke через HTTPS: `bootstrap` 200, штрихкод `4607004893568` → 325 ккал (Open Food Facts), неизвестный штрихкод → `found:false`; профиль/дневник/статистика/удаление работают; реальное фото борща через HTTPS → 200, «Щи», 180 ккал, ~2.7 с. Smoke-данные после проверки удалены — у владельца снова чистый онбординг (`profile:null`).
- **Меню-кнопка:** `setChatMenuButton` выполнен, `getChatMenuButton` возвращает `type:"web_app"`, `text:"Калории"`, `url:"https://gigaflow.48.103.239.38.nip.io/miniapp/"`.

## Конфигурация прода (важное)

- `MODEL_PROVIDER=gigachat`, `GIGACHAT_MODEL=GigaChat-2-Pro`, `HELPER_MODEL=GigaChat-2`, `AGENT_LANGUAGE=ru`.
- `TELEGRAM_RICH_REPLIES=auto`; `TELEGRAM_WIDGETS` не задан (auto), но виджеты отклоняются Telegram — до истечения `data/widget-refusal.json` (сутки) модель получает инструкцию писать без tg-widget.
- `SEARCH_PROVIDER=tavily`, но `TAVILY_API_KEY` в `.env` нет → `web_search` возвращает ошибку. Для ссылок используем `web_fetch`/GitHub API.
- `TRANSCRIBE_PROVIDER=auto`, `DEEPGRAM_API_KEY` есть, но Deepgram с VPS отвечал 401/fetch failed; GigaChat-транскрипция работает и используется как fallback в video-watch.
- `yt-dlp` установлен как uv-tool; PATH в `iva.service` включает `%h/.local/bin`.

## Известные проблемы / грабли

- `iva-brain.service` падает ночью: `[vault-commit] brain: owner changes: репозиторий выше vault: /home/iva/iva/vault`; `iva-update-check.service` — «no release on main yet» (не исправлялись).
- В репозитории уже были падающие/устаревшие тесты: `agent/instructions.md` 5894 знака при лимите 5000 (`instructions-map.test.ts`), `agent/provider.test.ts`/`telegram-inbound.test.ts` ждут «Iva» вместо «GigaFlow», Windows-тесты падают на symlink/fsync; полный `npm test` зависает на ACP-тестах. Точечные тесты: `agent/lib/gigachat.test.ts`, `agent/vision.test.ts`, `agent/lib/github-repo-suggest.test.ts`, `agent/lib/video-watch.test.ts`, `scripts/web-fetch-tool.test.ts` — зелёные.
- `web_fetch` на TikTok/YouTube сперва идёт в `watchVideo`, на остальных URL — штатный eve-тул. Для видео нужен yt-dlp и ffmpeg; при ошибке возвращается понятный `error`, не исключение.
- У бота в проде `data/trace/2026-12-21.jsonl` пишет трейсы; сессии в `data/sessions/`; Vault пользователей в `vault/users/<id>/` (владелец 1727165608, 7743871052, 619441096). Ночной rollup в клубе собирает только память владельца; у остальных — дневные дословные дневники.

## Поведение/предпочтения владельца

- Общение по-русски, кратко и по делу. Ценит быстрые ответы и экономию токенов/ресурсов дешёвого VPS. Просит фиксить и деплоить сразу; перед рискованными изменениями на проде делать бэкап.
- Память проекта ведём в этом `MEMORY.md` (корень `D:\Projects\ForSbers`, а также `GigaFlow_Server/MEMORY.md` в git); после крупных изменений обновлять.
