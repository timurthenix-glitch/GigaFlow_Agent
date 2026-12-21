const descriptions: Record<string, [string,string]> = {
  "agent-browser": [
    "Браузер",
    "Открывает сайты и делает снимки страниц."
  ],
  "background-check": [
    "Проверка процессов",
    "Проверяет, завершилась ли фоновая операция."
  ],
  "brief": [
    "Обзор дня",
    "Собирает встречи, письма и задачи на сегодня."
  ],
  "documents": [
    "Документы",
    "Читает PDF, Word и Excel, находит нужные данные."
  ],
  "giga-image": [
    "Изображения",
    "Создаёт картинки по описанию через GigaChat."
  ],
  "goal": [
    "Цели",
    "Отслеживает долгосрочные цели."
  ],
  "goal-check": [
    "Прогресс",
    "Проверяет, что изменилось по цели."
  ],
  "google-workspace": [
    "Google Workspace",
    "Работает с почтой, календарём и Диском после подключения."
  ],
  "helper": [
    "Помощник",
    "Выполняет отдельные поручения в фоне."
  ],
  "insight": [
    "Идея дня",
    "Предлагает идею на основе заметок."
  ],
  "make-plugin": [
    "Новые функции",
    "Помогает создавать расширения для бота."
  ],
  "report-problem": [
    "Сообщить о сбое",
    "Собирает сведения для диагностики ошибки."
  ],
  "rich-post": [
    "Публикации",
    "Оформляет посты с иллюстрациями."
  ],
  "rich-replies": [
    "Оформление ответов",
    "Добавляет таблицы, цитаты и кнопки."
  ],
  "scheduling": [
    "Расписание",
    "Планирует напоминания и регулярные действия."
  ],
  "security-defense": [
    "Защита",
    "Проверяет подозрительные инструкции."
  ],
  "self-map": [
    "Устройство бота",
    "Объясняет доступные функции и настройки."
  ],
  "task-management": [
    "Задачи",
    "Ведёт список дел и отмечает выполненное."
  ],
  "telegram-userbot": [
    "Telegram",
    "Работает от имени подключённого аккаунта."
  ],
  "update-recovery": [
    "Восстановление",
    "Помогает при сбое обновления."
  ],
  "watch": [
    "Мониторинг",
    "Проверяет подключённые источники на изменения."
  ],
  "web-research": [
    "Поиск в интернете",
    "Ищет источники и сравнивает сведения."
  ],
  "widgets": [
    "Виджеты",
    "Показывает данные в интерактивных карточках."
  ]
};
// Экран скиллов: read-only список из .eve/agent-summary.json (skills[] {name, description}),
// по 8 на страницу. Файл — продукт сборки eve; путь от deps.root (корень репо). В worktree
// его может не быть — тогда честный текст, а не пустой экран. Пагинацию (pg) двигает движок.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  button,
  buttonRow,
  escapeRichText,
  menuBackLine,
} from "../telegram-buttons.ts";

const PER_PAGE = 5;
const PARENT = "gmem";

interface SkillsContext {
  deps: { root: string };
  tr: (english: string, russian: string) => string;
}

interface SkillsState {
  page?: number;
}

interface Skill {
  name?: unknown;
  description?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function skillFrom(value: unknown): Skill {
  return isRecord(value) ? value : {};
}

function displayText(value: unknown, fallback: string): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") return value;
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value);
  }
  // eslint-disable-next-line @typescript-eslint/no-base-to-string -- JSON values retain the JavaScript screen's original String coercion.
  return String(value);
}

export default {
  parent: PARENT,
  render(st: SkillsState, ctx: SkillsContext) {
    const T = ctx.tr;
    let skills: unknown[] | null;
    try {
      const data: unknown = JSON.parse(
        readFileSync(join(ctx.deps.root, ".eve/agent-summary.json"), "utf8"),
      );
      const candidate = isRecord(data) ? data.skills : undefined;
      skills = Array.isArray(candidate) ? candidate : [];
    } catch {
      skills = null; // файла нет / битый — отличаем от «список пуст»
    }
    if (skills === null) {
      return {
        text: [
          `# ${T("🧩 Skills", "🧩 Навыки")}`,
          T(
            "Skill list is unavailable — .eve/agent-summary.json not found (it appears after a build).",
            "Список недоступен — .eve/agent-summary.json не найден (появляется после сборки).",
          ),
          menuBackLine({ tr: T }, PARENT),
        ].join("\n\n"),
      };
    }
    if (skills.length === 0) {
      return {
        text: [
          `# ${T("🧩 Skills", "🧩 Навыки")}`,
          T("No skills registered.", "Нет подключённых навыков."),
          menuBackLine({ tr: T }, PARENT),
        ].join("\n\n"),
      };
    }
    const pages = Math.ceil(skills.length / PER_PAGE);
    const page = Math.min(Math.max(st.page || 0, 0), pages - 1);
    st.page = page;
    const body = skills
      .slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE)
      .map((value) => {
        const skill = skillFrom(value);
        const name = escapeRichText(displayText(skill.name, "?"));
        const desc = escapeRichText(
          displayText(skill.description, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60),
        );
        const entry = descriptions[displayText(skill.name, "")];
        return entry ? T(`**${name}**\n\n> ${desc}`, `**${entry[0]}**\n\n> ${entry[1]}`) : `**${name}**\n\n> ${desc}`;
      })
      .join("\n\n");
    const lines = [
      `# ${T(`🧩 Skills (${skills.length})`, `🧩 Навыки (${skills.length})`)}`,
      body,
    ];
    if (pages > 1) {
      lines.push(
        buttonRow([
          button("‹", `iva_menu:sk:pg:${page > 0 ? page - 1 : 0}`),
          button(`${page + 1}/${pages}`, `iva_menu:sk:pg:${page}`),
          button(
            "›",
            `iva_menu:sk:pg:${page < pages - 1 ? page + 1 : pages - 1}`,
          ),
        ]),
      );
    }
    lines.push(menuBackLine({ tr: T }, PARENT));
    return { text: lines.join("\n\n") };
  },
  on(...args: unknown[]) {
    void args;
  },
};
