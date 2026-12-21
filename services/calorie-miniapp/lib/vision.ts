import {
  gigachatConfig,
  gigachatFetch,
  uploadGigachatImage,
} from "../../../agent/lib/gigachat.ts";
import { HttpError } from "./errors.ts";
import { round1, sumTotals } from "./nutrition.ts";
import { cleanInline } from "./text.ts";
import type { EntryComponent, Per100 } from "./types.ts";

export type RecognitionConfidence = "high" | "medium" | "low";

export interface RecognitionResult {
  dish: string;
  emoji: string;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  per100: Per100;
  confidence: RecognitionConfidence;
  components: EntryComponent[];
}

const MAX_IMAGE_BYTES = 6_000_000;
const VISION_TIMEOUT_MS = 95_000;

function buildPrompt(hint?: string): string {
  const cleanHint =
    typeof hint === "string" ? cleanInline(hint).slice(0, 200) : "";
  return [
    "Ты — нутрициолог и эксперт по русской кухне. Определи по фотографии, что за блюдо и сколько еды на тарелке. Оцени съедобную порцию в граммах и пищевую ценность именно этой порции.",
    "Верни ТОЛЬКО валидный JSON без markdown-обёртки и без пояснений, строго такой формы:",
    '{"dish":"название блюда по-русски","emoji":"одно эмодзи","items":[{"name":"компонент по-русски","grams":100,"kcal":100,"protein":5,"fat":4,"carbs":12}],"grams":250,"kcal":300,"protein":15,"fat":12,"carbs":30,"confidence":"high"}',
    "Поля: dish — короткое название всего блюда; items — отдельные компоненты, которые видно (если блюдо однородное — один компонент); grams/kcal/protein/fat/carbs у items — на указанную порцию компонента; итоговые поля — сумма по всем items; confidence — high/medium/low. Только числа без единиц измерения.",
    'Если на фото нет еды — верни {"dish":"","items":[],"grams":0,"kcal":0,"protein":0,"fat":0,"carbs":0,"confidence":"low"}.',
    cleanHint ? `Комментарий пользователя к фото (уточнение блюда или веса): ${cleanHint}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim().replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function clampNumber(value: unknown, min: number, max: number, fallback = 0): number {
  const number = toNumber(value);
  if (number === null) return fallback;
  return Math.min(max, Math.max(min, number));
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return cleanInline(value).slice(0, max);
}

const EMOJI_RULES: ReadonlyArray<[RegExp, string]> = [
  [/суп|борщ|щи|солянк|уха|рассольник|бульон|окрошк/i, "🍲"],
  [/салат/i, "🥗"],
  [/пицц/i, "🍕"],
  [/бургер|чизбургер|гамбургер/i, "🍔"],
  [/паст|макарон|спагетти|лазань/i, "🍝"],
  [/куриц|курин|мяс|стейк|котлет|шашлык|свинин|говядин|индейк/i, "🍗"],
  [/рыб|лосос|семг|сёмг|тунец|селед|селёд/i, "🐟"],
  [/яйц|яичн|омлет/i, "🍳"],
  [/плов|рис/i, "🍚"],
  [/греч|каш|овсян|мюсли|хлопь/i, "🥣"],
  [/бутерброд|сэндвич|тост|хлеб|батон|булк/i, "🥪"],
  [/сыр/i, "🧀"],
  [/творог|йогурт|кефир|молок|сметан|сливк/i, "🥛"],
  [/шоколад|конфет|батончик/i, "🍫"],
  [/торт|десерт|пирожн|печень|пирог|блин|сырник|круассан|вафл/i, "🍰"],
  [/морожен/i, "🍨"],
  [/кофе|капучино|латте|эспрессо|американо/i, "☕"],
  [/чай/i, "🍵"],
  [/яблок/i, "🍎"],
  [/банан/i, "🍌"],
  [/ягод|клубник|малин|черник|смородин|виноград/i, "🍓"],
  [/авокадо/i, "🥑"],
  [/помидор|томат/i, "🍅"],
  [/огурец/i, "🥒"],
  [/орех|миндал|кешью|фундук/i, "🥜"],
  [/картоф|пюре/i, "🥔"],
  [/апельсин|мандарин/i, "🍊"],
];

export function fallbackEmoji(dish: string, components: readonly { name: string }[] = []): string {
  const haystack = [dish, ...components.map((item) => item.name)].join(" ");
  for (const [pattern, emoji] of EMOJI_RULES) {
    if (pattern.test(haystack)) return emoji;
  }
  return "🍽️";
}

function normalizeEmoji(value: unknown, dish: string, items: readonly EntryComponent[]): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0 && trimmed.length <= 12 && /\p{Extended_Pictographic}/u.test(trimmed)) {
      return trimmed;
    }
  }
  return fallbackEmoji(dish, items);
}

function normalizeConfidence(value: unknown): RecognitionConfidence {
  if (typeof value === "string") {
    const text = value.toLowerCase();
    if (/high|высок|уверен/.test(text)) return "high";
    if (/low|низк|плох|сомнительн/.test(text)) return "low";
  }
  return "medium";
}

function sanitizeComponent(raw: unknown): EntryComponent | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const name = cleanText(item.name, 100);
  const gramsRaw = toNumber(item.grams);
  if (!name || gramsRaw === null || gramsRaw <= 0) return null;
  const grams = Math.min(5000, Math.max(1, round1(gramsRaw)));
  return {
    name,
    grams,
    kcal: Math.round(clampNumber(item.kcal, 0, 10_000, 0)),
    protein: round1(clampNumber(item.protein, 0, 600, 0)),
    fat: round1(clampNumber(item.fat, 0, 600, 0)),
    carbs: round1(clampNumber(item.carbs, 0, 1500, 0)),
  };
}

/** Достаёт JSON из ответа модели: снимает markdown-обёртку и ищет объект. */
export function parseRecognitionContent(content: string): unknown {
  const cleaned = content
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        /* ниже общая ошибка */
      }
    }
  }
  throw new HttpError(
    502,
    "VISION_BAD_RESPONSE",
    "Не получилось разобрать ответ распознавания. Попробуйте ещё раз или добавьте блюдо вручную.",
  );
}

/**
 * Приводит ответ модели к безопасному виду. Итоги считаются по компонентам,
 * а не берутся из полей модели, чтобы суммы всегда сходились.
 */
export function normalizeRecognition(raw: unknown): RecognitionResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new HttpError(502, "VISION_BAD_RESPONSE", "Распознавание вернуло пустой ответ. Попробуйте ещё раз.");
  }
  const data = raw as Record<string, unknown>;
  let components: EntryComponent[] = [];
  if (Array.isArray(data.items)) {
    components = data.items
      .slice(0, 16)
      .map(sanitizeComponent)
      .filter((item): item is EntryComponent => item !== null);
  }
  let dish = cleanText(data.dish ?? data.name, 100);
  if (components.length === 0) {
    const grams = toNumber(data.grams);
    const kcal = toNumber(data.kcal);
    if (grams !== null && grams > 0 && kcal !== null && kcal >= 0) {
      const single: EntryComponent = {
        name: dish || "Блюдо",
        grams: Math.min(5000, Math.max(1, round1(grams))),
        kcal: Math.round(clampNumber(data.kcal, 0, 10_000, 0)),
        protein: round1(clampNumber(data.protein, 0, 600, 0)),
        fat: round1(clampNumber(data.fat, 0, 600, 0)),
        carbs: round1(clampNumber(data.carbs, 0, 1500, 0)),
      };
      components = [single];
    }
  }
  const grams = round1(components.reduce((sum, item) => sum + item.grams, 0));
  if (components.length === 0 || grams <= 0) {
    throw new HttpError(
      422,
      "NO_FOOD",
      "Не вижу еды на фото. Попробуйте снять тарелку целиком при хорошем свете или добавьте блюдо вручную.",
    );
  }
  if (!dish) dish = components.length === 1 ? components[0].name : components.map((item) => item.name).join(", ");
  dish = dish.slice(0, 100);
  const totals = sumTotals(components);
  const per100: Per100 = {
    kcal: round1((totals.kcal / grams) * 100),
    protein: round1((totals.protein / grams) * 100),
    fat: round1((totals.fat / grams) * 100),
    carbs: round1((totals.carbs / grams) * 100),
  };
  return {
    dish,
    emoji: normalizeEmoji(data.emoji, dish, components),
    grams,
    kcal: totals.kcal,
    protein: totals.protein,
    fat: totals.fat,
    carbs: totals.carbs,
    per100,
    confidence: normalizeConfidence(data.confidence),
    components,
  };
}

function validateImageDataUrl(image: unknown): { dataUrl: string } {
  if (typeof image !== "string" || image.length < 64) {
    throw new HttpError(400, "PHOTO_REQUIRED", "Добавьте фотографию блюда.");
  }
  const match = /^data:(image\/(?:jpeg|jpg|png));base64,([A-Za-z0-9+/=\s]+)$/i.exec(image);
  if (!match) {
    throw new HttpError(400, "PHOTO_FORMAT", "Поддерживаются фотографии в JPEG или PNG.");
  }
  const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (bytes.length === 0) throw new HttpError(400, "PHOTO_FORMAT", "Не удалось прочитать фотографию.");
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, "PHOTO_TOO_LARGE", "Фотография слишком большая. Выберите снимок поменьше.");
  }
  const isJpeg = mime === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng =
    mime === "image/png" &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  if (!isJpeg && !isPng) {
    throw new HttpError(400, "PHOTO_FORMAT", "Файл не похож на фотографию JPEG или PNG.");
  }
  return { dataUrl: `data:${mime};base64,${bytes.toString("base64")}` };
}

export interface RecognizeDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
}

/** Распознаёт блюдо по фото через GigaChat (vision) и возвращает нормализованный результат. */
export async function recognizeFood(
  input: { image: unknown; hint?: unknown },
  deps: RecognizeDeps = {},
): Promise<RecognitionResult> {
  const { dataUrl } = validateImageDataUrl(input.image);
  const env = deps.env ?? process.env;
  const log = deps.log ?? (() => undefined);
  const config = gigachatConfig(env);
  if (!config.apiKey) {
    throw new HttpError(
      503,
      "VISION_NOT_CONFIGURED",
      "Распознавание по фото пока не настроено. Добавьте блюдо вручную.",
    );
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  let uploaded = await uploadGigachatImage(config, dataUrl, fetchImpl);
  if (!uploaded) {
    // /files у GigaChat изредка отвечает 500 даже на корректное фото — одна пауза и повтор.
    await new Promise((resolve) => setTimeout(resolve, 800));
    uploaded = await uploadGigachatImage(config, dataUrl, fetchImpl);
  }
  if (!uploaded) {
    throw new HttpError(
      502,
      "VISION_UPLOAD_FAILED",
      "Не получилось загрузить фото для распознавания. Попробуйте ещё раз.",
    );
  }

  const model = (env.GIGACHAT_VISION_MODEL ?? "").trim() || (env.GIGACHAT_MODEL ?? "").trim() || "GigaChat-2-Pro";
  const hint = typeof input.hint === "string" ? input.hint : undefined;
  const client = gigachatFetch(config, fetchImpl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
  let response: Response;
  try {
    response = await client(`${config.baseURL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        max_tokens: 1400,
        temperature: 0.15,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: buildPrompt(hint) },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new HttpError(
        504,
        "VISION_TIMEOUT",
        "Распознавание задержалось. Попробуйте ещё раз или добавьте блюдо вручную.",
      );
    }
    log(`[vision] request failed: ${(error as Error).name}: ${(error as Error).message.slice(0, 200)}`);
    throw new HttpError(
      502,
      "VISION_UNAVAILABLE",
      "Не получилось связаться с сервисом распознавания. Попробуйте ещё раз.",
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    log(`[vision] GigaChat HTTP ${response.status}: ${detail}`);
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(
        503,
        "VISION_UNAVAILABLE",
        "Сервис распознавания временно недоступен. Добавьте блюдо вручную или попробуйте позже.",
      );
    }
    if (response.status === 429) {
      throw new HttpError(
        429,
        "VISION_BUSY",
        "GigaChat сейчас занят. Подождите пару секунд и попробуйте снова.",
      );
    }
    if (response.status === 413) {
      throw new HttpError(413, "PHOTO_TOO_LARGE", "Фотография слишком большая. Выберите снимок поменьше.");
    }
    throw new HttpError(
      502,
      "VISION_FAILED",
      "Не получилось распознать блюдо. Попробуйте ещё раз или добавьте вручную.",
    );
  }

  let content = "";
  try {
    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const rawContent = json.choices?.[0]?.message?.content;
    if (typeof rawContent === "string") content = rawContent;
    else if (Array.isArray(rawContent)) {
      content = rawContent
        .map((part) =>
          typeof part === "object" && part !== null && typeof (part as { text?: unknown }).text === "string"
            ? (part as { text: string }).text
            : "",
        )
        .join("");
    }
  } catch {
    content = "";
  }
  if (!content.trim()) {
    throw new HttpError(
      502,
      "VISION_EMPTY",
      "Модель не вернула описание блюда. Попробуйте другое фото или добавьте вручную.",
    );
  }
  return normalizeRecognition(parseRecognitionContent(content));
}
