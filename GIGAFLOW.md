# GigaFlow на своём сервере

[English](#english)

Для установки понадобятся Ubuntu, обычный пользователь с доступом к sudo, токен своего Telegram-бота от [BotFather](https://t.me/BotFather) и ключ из настроек проекта GigaChat API.

## Установка на Ubuntu

Скачайте установщик, просмотрите его и запустите от обычного пользователя.

```bash
curl -fsSL https://raw.githubusercontent.com/timurthenix-glitch/GigaFlow_Agent/main/install.sh -o install.sh
less install.sh
bash install.sh
```

Установщик подготовит Node.js, сертификат для GigaChat и автозапуск. В мастере укажите токен Telegram и ключ GigaChat. После настройки отправьте своему боту /start и проверьте ответ на сообщение.

## Настройки

Все параметры перечислены в [.env.example](./.env.example). Значения для своего сервера храните в локальном файле `.env`.

| Переменная | Назначение |
| --- | --- |
| TELEGRAM_BOT_TOKEN | Токен бота |
| TELEGRAM_ALLOWED_USER_IDS | Telegram ID участников с доступом |
| MODEL_PROVIDER | Для GigaChat укажите `gigachat` |
| GIGACHAT_API_KEY | Ключ проекта GigaChat |
| GIGACHAT_MODEL | По умолчанию `GigaChat-2-Pro` |
| GIGACHAT_SCOPE | Тип доступа проекта |
| NODE_EXTRA_CA_CERTS | Путь к дополнительному сертификату |
| USER_DAILY_MESSAGE_LIMIT | По умолчанию 100 сообщений на участника в сутки |
| USER_DAILY_TOKEN_LIMIT | По умолчанию 150 000 токенов на участника в сутки |

Команда `/model` показывает доступные модели. Выбор зависит от проекта и прав ключа. Параметры контекста и доступные форматы сверяйте с настройками провайдера.

| Модель | Пример задачи |
| --- | --- |
| GigaChat-3-Lightning | Короткие вопросы |
| GigaChat-2-Pro | Инструкции и код |
| GigaChat-2-Max | Творческие задачи |
| GigaChat-3-Ultra | Работа с текстом |

[Мастер установки](./docs/ru/install.md) · [Провайдеры](./docs/providers.md)

## English

On Ubuntu, run the commands above as a regular user with sudo access. Use a bot token from [BotFather](https://t.me/BotFather) and a GigaChat API project key. Review the installer before running it. Follow the setup wizard and send /start to your bot to check the connection.

Keep credentials in the local `.env` file. See [.env.example](./.env.example) for all options. Set `MODEL_PROVIDER=gigachat`, enter your project key in `GIGACHAT_API_KEY` and set `TELEGRAM_ALLOWED_USER_IDS` to the permitted Telegram IDs. Use /model to check which models your project supports. The default model is GigaChat-2-Pro. Daily limits default to 100 messages and 150,000 tokens per member. Adjust them with `USER_DAILY_MESSAGE_LIMIT` and `USER_DAILY_TOKEN_LIMIT`.

[Installation guide](./docs/install.md) · [Providers](./docs/providers.md)
