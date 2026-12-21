# GigaFlow · Питание

Telegram Mini App — дневник калорий внутри бота GigaFlow. Открывается кнопкой
**«Питание»** рядом с полем ввода в личном чате.

Прод: <https://gigaflow.48.103.239.38.nip.io/miniapp/>

## Что умеет

- **Онбординг за 30 секунд.** Пол, возраст, рост, вес, цель и активность. Норма
  считается по формуле Миффлина — Сан Жеора: похудение — дефицит 15% (не ниже
  1200/1500 ккал), поддержание — TDEE, набор — профицит 10%. Белки 1,5–1,8 г/кг,
  жиры 27% калорий, углеводы — остаток.
- **Фото блюда.** GigaChat-2-Pro (vision) оценивает блюдо, порции и КБЖУ,
  возвращает компоненты. Пользователь проверяет название, граммы и приём пищи
  перед добавлением. Фото не сохраняется на сервере.
- **Штрихкоды российских продуктов.** Сначала Open Food Facts (там есть КБЖУ),
  затем проверенная локальная карточка, затем Национальный каталог (ГС1 РУС) и
  каталог METRO (поиск по штрихкоду), затем barcode-list.ru (название). Если
  КБЖУ в базах нет, значения с упаковки вводятся вручную; карточка со штрихкодом
  автоматически попадает в общий кэш и подставляется всем пользователям.
- **Ручное добавление.** Быстрые подсказки базовых продуктов, пересчёт порции,
  возможность оставить БЖУ пустыми.
- **Дневник и прогресс.** Приёмы пищи по датам, редактирование порции, удаление,
  среднее за 7/14 дней, график калорий и последние дни.
- **Профиль.** Изменение параметров с пересчётом нормы, раскрывающаяся формула
  расчёта, хранение данных только на своём сервере.
- Светлая и тёмная темы Telegram, мобильная вёрстка, нативные `<dialog>`-шиты,
  фокус-стейты, `prefers-reduced-motion`, тактильный отклик Telegram.

### Запуск внутри Telegram

Официальный `telegram-web-app.js` подключается лениво и только если в окне ещё
нет `Telegram.WebApp` с непустым `initData`. Если SDK не загрузился (медленная
сеть или недоступен `telegram.org`), приложение берёт `tgWebAppData` и
`tgWebAppThemeParams` из hash ссылки — их передаёт сам Telegram — и работает
через встроенный минимальный fallback. Поэтому экран «Откройте через Telegram»
появляется только вне Telegram, а не внутри клиента. CSP разрешает скрипт
только с `https://telegram.org`; после загрузки SDK вызываются `ready()` и
`expand()`.

## Архитектура

```
services/calorie-miniapp/
  server.ts                  точка входа, Node 24 запускает TS без сборки
  lib/auth.ts                проверка Telegram WebApp initData (HMAC-SHA256)
  lib/nutrition.ts           валидация, Миффлин — Сан Жеор, КБЖУ
  lib/store.ts               JSON-хранилище: один файл на пользователя
  lib/products.ts            цепочка источников по штрихкоду + кэш
  lib/known-products.ts      проверенные карточки товаров, которых нет в базах
  lib/national-catalog.ts    поиск и разбор карточек Национального каталога
  lib/metro.ts               GraphQL METRO: поиск по штрихкоду и КБЖУ
  lib/shared-products.ts     общий кэш ручных карточек (без персональных данных)
  lib/vision.ts              GigaChat vision, промпт, разбор и нормализация JSON
  lib/http-app.ts            HTTP API, статика, CSP, лимиты, rate limit
  public/                    SPA без сборщика: HTML, CSS, ES-модули, шрифты, иконки
  scripts/set-menu-button.mjs устанавливает web_app-кнопку в Bot API
  deploy/                    systemd-юнит и nginx-конфиг прода
```

Сервис слушает `127.0.0.1:8731`; nginx отдаёт его по HTTPS на `/miniapp/`.
Данные — `data/calorie-miniapp/users/<telegram_id>.json` и общий кэш
`data/calorie-miniapp/shared-products.json` (gitignored). Внешние библиотеки
фронтенда: `@zxing/library` 0.23.0 (Apache-2.0, локальное сканирование
штрихкодов), Phosphor Icons (MIT), шрифты Golos Text и Unbounded (OFL) — всё
лежит локально в `public/assets`, CDN не используется.

## API

Все методы, кроме `/api/health`, требуют заголовок `X-Telegram-Init-Data` (или
`Authorization: tma <initData>`). Сервер проверяет подпись, срок `auth_date`
(24 часа) и allowlist `TELEGRAM_ALLOWED_USER_IDS`. В браузере вне Telegram
приложение показывает экран «Откройте через Telegram».

| Метод | Путь | Назначение |
| --- | --- | --- |
| GET | `/api/health` | проверка живости |
| GET | `/api/bootstrap?date=YYYY-MM-DD` | пользователь, профиль, норма, день, частые и сохранённые блюда |
| PUT | `/api/profile` | сохранить анкету, вернуть норму |
| GET | `/api/diary?date=` | записи и итоги дня |
| POST | `/api/diary/entries` | добавить запись (photo/barcode/manual) |
| PATCH | `/api/diary/entries` | изменить порцию/приём пищи |
| DELETE | `/api/diary/entries?date=&id=` | удалить запись |
| GET | `/api/stats?end=&days=14` | итоги по дням |
| GET | `/api/products/barcode/:code` | найти продукт по штрихкоду |
| POST | `/api/products/custom` | запомнить продукт по штрихкоду или своё блюдо (ручное обновляется по названию) |
| POST | `/api/recognize` | распознать фото через GigaChat |

Распознавание сериализовано (у GigaChat физлица один поток), лимит по умолчанию
15 фото в час на пользователя, фото до 6 МБ после сжатия на клиенте (JPEG,
длинная сторона 1280 px), таймаут 95 секунд.

## Локальный запуск

Нужен Node.js 24+.

```powershell
$env:TELEGRAM_BOT_TOKEN = "123456:TEST_TOKEN"
$env:TELEGRAM_ALLOWED_USER_IDS = "42"
$env:CALORIE_MINIAPP_DATA_DIR = "$env:TEMP\gf-calorie-data"
$env:MINIAPP_PORT = "8731"
node services/calorie-miniapp/server.ts
```

Открой `http://127.0.0.1:8731/miniapp/`. В обычном браузере нужен валидный
`initData` (его подписывает тестовый бот-токен) — в e2e-тестах он подставляется
через `window.Telegram.WebApp`. Для реального распознавания добавь
`GIGACHAT_API_KEY` и модель (`GIGACHAT_MODEL`, по умолчанию `GigaChat-2-Pro`).
На проде TLS-сертификат GigaChat подключается через `NODE_EXTRA_CA_CERTS` из
`.env`.

## Тесты

```powershell
node --test services/calorie-miniapp/lib/*.test.ts
```

60 тестов: расчёты КБЖУ, initData, хранилище, продукты (OFF, проверенные
карточки, Национальный каталог, METRO, barcode-list, общий кэш), разбор
vision-ответа, интеграционный HTTP (авторизация, дневник, статистика, штрихкоды,
свои блюда, лимит распознавания, статика и path traversal). Визуальный e2e —
Playwright на 390×844: онбординг, ручное добавление, штрихкод, фото, прогресс,
профиль, редактирование/удаление, тёмная тема.

## Переменные окружения

| Переменная | По умолчанию | Смысл |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | — (обязательна) | проверка initData |
| `TELEGRAM_ALLOWED_USER_IDS` | пусто = все | allowlist пользователей |
| `GIGACHAT_API_KEY` | — | ключ GigaChat для фото |
| `GIGACHAT_MODEL` / `GIGACHAT_VISION_MODEL` | `GigaChat-2-Pro` | модель распознавания |
| `CALORIE_MINIAPP_DATA_DIR` | `data/calorie-miniapp` | JSON-данные пользователей |
| `MINIAPP_PORT` | `8731` | локальный порт |
| `MINIAPP_HOST` | `127.0.0.1` | интерфейс прослушивания |
| `MINIAPP_BASE_PATH` | `/miniapp` | префикс пути за nginx |
| `ASSISTANT_TIMEZONE` | `Europe/Moscow` | «сегодня» по умолчанию |
| `MINIAPP_RECOGNITION_HOURLY_LIMIT` | `15` | лимит фото в час на пользователя |
| `NODE_EXTRA_CA_CERTS` | — | корневой сертификат НУЦ Минцифры для GigaChat |

## Деплой на VPS (проверенный порядок)

1. `git push origin main` из `GigaFlow_Server`.
2. На VPS: обновить рабочую копию (`git fetch origin main && git reset --hard
   origin/main`), при необходимости `npm ci`, затем `npm run build`.
3. Положить `deploy/iva-miniapp.service` в
   `/home/iva/.config/systemd/user/iva-miniapp.service`, выполнить
   `systemctl --user daemon-reload && systemctl --user enable --now
   iva-miniapp.service`. Проверить `is-active` и
   `curl http://127.0.0.1:8731/miniapp/api/health`.
4. nginx: конфиг `deploy/nginx-gigaflow.conf` устанавливается в
   `/etc/nginx/sites-available/gigaflow` (бэкап старого — в
   `/home/iva/deploy-backups/`). Сертификат Let's Encrypt для
   `gigaflow.48.103.239.38.nip.io` и `48.103.239.38.nip.io` лежит в
   `/etc/letsencrypt/live/gigaflow-miniapp/`. Продление —
   `gigaflow-certbot.timer` → `certbot renew` (пакет `certbot` в `/usr/bin`).
5. Зарегистрировать кнопку: из `/home/iva/iva` с `.env` выполнить
   `node services/calorie-miniapp/scripts/set-menu-button.mjs`.
6. Проверить HTTPS: `curl https://gigaflow.48.103.239.38.nip.io/miniapp/api/health`.

## Ограничения и заметки

- Домен `*.nip.io` бесплатный и указывает на IP VPS; для продакшена лучше
  привязать свой домен и перевыпустить сертификат.
- Распознавание и КБЖУ из Open Food Facts приблизительные; в интерфейсе есть
  подсказки проверить порцию и упаковку.
- `barcode-list.ru` не отдаёт КБЖУ и просит Crawl-delay 10 секунд: сервис делает
  к нему не чаще одного запроса в 10 секунд и кэширует ответы в памяти процесса.
- Камера в настольном Telegram может быть недоступна — тогда работают ручной ввод
  цифр и загрузка фото штрихкода.
- Персональные данные (анкета, дневник) не покидают VPS. Наружу уходят только
  запросы к Open Food Facts / barcode-list.ru по штрихкоду и фото в GigaChat при
  распознавании.
