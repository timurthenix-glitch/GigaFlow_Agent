// «Посмотреть» видео по ссылке: yt-dlp достаёт метаданные и файл, ffmpeg — раскадровку
// и звук, vision-модель читает текст с кадров, transcribe пересказывает речь.
// Используется web_fetch для ссылок TikTok/YouTube: у обычного HTML-запроса там пустая
// страница-заглушка, а не содержимое ролика.
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeImage } from "../vision.ts";
import { transcribe } from "../transcribe.ts";
import { transcribeGigachat } from "./gigachat.ts";
import { resolveModelProvider } from "./model-provider.ts";
import { recordVisionUsage } from "./usage-tap.ts";

const MAX_DURATION_SEC = 300;
const TARGET_FRAMES = 12;
const FRAME_WIDTH = 360;
// TikTok отдаёт тот же ролик в HEVC 1080p и H.264 540p. На дешёвом VPS HEVC-декодирование
// кадров занимает десятки секунд, H.264 — единицы; для OCR 540p достаточно.
const FRAME_FORMAT =
  "best[ext=mp4][vcodec^=h264][height<=720]/best[ext=mp4][vcodec^=h264]/best[height<=720]/best";
const FRAME_PROMPT =
  "Это раскадровка короткого видео: кадры идут по порядку слева направо и сверху вниз. " +
  "Для каждого кадра выпиши весь видимый на экране текст дословно — особенно URL, имена " +
  "пользователей, названия репозиториев и навыков; затем коротко опиши, что происходит. " +
  "В конце отдельно перечисли все найденные ссылки и репозитории.";

export class VideoWatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VideoWatchError";
  }
}

export type VideoInfo = {
  title: string;
  uploader: string;
  durationSec: number;
  description: string;
  webpageUrl: string;
};

export type VideoReportInput = {
  url: string;
  title: string;
  uploader: string;
  durationSec: number;
  description: string;
  transcript: string;
  frames: string;
};

export function isVideoUrl(input: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname;
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    if (host === "vm.tiktok.com" || host === "vt.tiktok.com")
      return path.length > 1;
    return (
      path.startsWith("/t/") ||
      path.includes("/video/") ||
      path.includes("/photo/") ||
      path.startsWith("/embed/")
    );
  }
  if (host === "youtu.be") return path.length > 1;
  if (host === "youtube.com" || host.endsWith(".youtube.com")) {
    return (
      path === "/watch" ||
      path.startsWith("/shorts/") ||
      path.startsWith("/live/") ||
      path.startsWith("/embed/")
    );
  }
  return false;
}

/** Шаг между кадрами раскадровки: до TARGET_FRAMES кадров на ролик. */
export function frameIntervalSeconds(durationSec: number): number {
  const safe =
    Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 12;
  return Math.max(1, safe / TARGET_FRAMES);
}

export function formatVideoReport(input: VideoReportInput): string {
  const parts: string[] = [];
  parts.push(`Видео: ${input.title.trim() || "без названия"}`);
  if (input.uploader.trim()) parts.push(`Автор: ${input.uploader.trim()}`);
  parts.push(`Ссылка: ${input.url}`);
  if (input.durationSec > 0)
    parts.push(`Длительность: ${Math.round(input.durationSec)} с`);
  const description = input.description.trim();
  if (description)
    parts.push(`Описание под видео:\n${description.slice(0, 2000)}`);
  parts.push(
    input.transcript.trim()
      ? `Расшифровка аудио:\n${input.transcript.trim().slice(0, 12000)}`
      : "Расшифровка аудио: недоступна.",
  );
  parts.push(
    input.frames.trim()
      ? "Раскадровка (кадры идут по порядку слева направо и сверху вниз; текст с экрана распознан автоматически, возможны опечатки):\n" +
          input.frames.trim().slice(0, 12000)
      : "Кадры: не удалось получить описание.",
  );
  return parts.join("\n\n");
}

type CommandOptions = { timeoutMs: number; signal?: AbortSignal };
type CommandResult = { stdout: string; stderr: string };
export type RunCommand = (
  command: string,
  args: string[],
  options: CommandOptions,
) => Promise<CommandResult>;

const runExecFile: RunCommand = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        timeout: options.timeoutMs,
        windowsHide: true,
        ...(options.signal ? { signal: options.signal } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = error as NodeJS.ErrnoException & {
            stdout?: string;
            stderr?: string;
            killed?: boolean;
            signal?: string | null;
          };
          detail.stdout = String(stdout ?? "");
          detail.stderr = String(stderr ?? "");
          reject(detail);
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });

function missingExecutable(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

function commandError(what: string, error: unknown): VideoWatchError {
  if (error instanceof VideoWatchError) return error;
  const detail = error as NodeJS.ErrnoException & {
    stderr?: string;
    killed?: boolean;
    signal?: string | null;
  };
  if (detail?.killed || detail?.signal === "SIGTERM")
    return new VideoWatchError(`${what}: превышено время ожидания`);
  const tail = (detail?.stderr ?? "")
    .trim()
    .split("\n")
    .filter(Boolean)
    .slice(-3)
    .join(" ")
    .slice(0, 400);
  return new VideoWatchError(
    `${what}: ${tail || detail?.message || String(error)}`.slice(0, 600),
  );
}

type YtDlp = { command: string; prefix: string[] };
let resolvedYtDlp: YtDlp | null = null;

async function ytDlpLauncher(
  run: RunCommand,
  signal?: AbortSignal,
): Promise<YtDlp> {
  if (resolvedYtDlp) return resolvedYtDlp;
  const explicit = (process.env.YT_DLP_BIN ?? "").trim();
  if (explicit) {
    resolvedYtDlp = { command: explicit, prefix: [] };
    return resolvedYtDlp;
  }
  try {
    await run("yt-dlp", ["--version"], { timeoutMs: 15_000, signal });
    resolvedYtDlp = { command: "yt-dlp", prefix: [] };
    return resolvedYtDlp;
  } catch (error) {
    if (!missingExecutable(error)) throw error;
  }
  try {
    await run("uvx", ["--quiet", "yt-dlp", "--version"], {
      timeoutMs: 60_000,
      signal,
    });
    resolvedYtDlp = { command: "uvx", prefix: ["--quiet", "yt-dlp"] };
    return resolvedYtDlp;
  } catch (error) {
    if (missingExecutable(error))
      throw new VideoWatchError(
        "Не найден yt-dlp: установи `uv tool install yt-dlp` (или добавь yt-dlp в PATH)",
      );
    throw error;
  }
}

async function runYtDlp(
  run: RunCommand,
  args: string[],
  options: CommandOptions,
): Promise<CommandResult> {
  const launcher = await ytDlpLauncher(run, options.signal);
  return run(launcher.command, [...launcher.prefix, ...args], options);
}

/** Разбор вывода `yt-dlp --dump-single-json`: терпим служебные строки вокруг JSON. */
export function parseVideoInfo(stdout: string, fallbackUrl: string): VideoInfo {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end < start)
    throw new VideoWatchError("yt-dlp вернул нечитаемые метаданные видео");
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new VideoWatchError("yt-dlp вернул нечитаемые метаданные видео");
  }
  const text = (key: string): string =>
    typeof raw[key] === "string" ? raw[key].trim() : "";
  const duration = Number(raw.duration);
  return {
    title: text("title") || text("fulltitle") || "Видео",
    uploader: text("uploader") || text("uploader_id") || text("channel"),
    durationSec: Number.isFinite(duration) && duration > 0 ? duration : 0,
    description: text("description"),
    webpageUrl: text("webpage_url") || fallbackUrl,
  };
}

async function fetchVideoInfo(
  url: string,
  run: RunCommand,
  signal?: AbortSignal,
): Promise<VideoInfo> {
  let result: CommandResult;
  try {
    result = await runYtDlp(
      run,
      [
        "--dump-single-json",
        "--skip-download",
        "--no-playlist",
        "--no-warnings",
        "--",
        url,
      ],
      { timeoutMs: 60_000, signal },
    );
  } catch (error) {
    throw commandError("yt-dlp не смог прочитать ссылку", error);
  }
  return parseVideoInfo(result.stdout, url);
}

async function downloadVideo(
  url: string,
  dir: string,
  run: RunCommand,
  signal?: AbortSignal,
): Promise<string> {
  try {
    await runYtDlp(
      run,
      [
        "--no-playlist",
        "--no-progress",
        "--no-warnings",
        "-f",
        FRAME_FORMAT,
        "--merge-output-format",
        "mp4",
        "-o",
        join(dir, "video.%(ext)s"),
        "--",
        url,
      ],
      { timeoutMs: 180_000, signal },
    );
  } catch (error) {
    throw commandError("yt-dlp не смог скачать видео", error);
  }
  const names = await readdir(dir);
  const candidates: Array<{ path: string; size: number }> = [];
  for (const name of names) {
    if (
      !name.startsWith("video.") ||
      /\.(json|part|ytdl|jpg|jpeg|png|txt|log)$/iu.test(name)
    )
      continue;
    const path = join(dir, name);
    const info = await stat(path);
    if (info.isFile() && info.size > 0)
      candidates.push({ path, size: info.size });
  }
  candidates.sort((a, b) => b.size - a.size);
  if (candidates.length === 0)
    throw new VideoWatchError("yt-dlp не сохранил файл видео");
  return candidates[0].path;
}

async function probeDuration(
  videoPath: string,
  run: RunCommand,
  signal?: AbortSignal,
): Promise<number> {
  try {
    const { stdout } = await run(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=nw=1:nk=1",
        videoPath,
      ],
      { timeoutMs: 15_000, signal },
    );
    const value = Number(stdout.trim());
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

async function makeAudio(
  videoPath: string,
  dir: string,
  run: RunCommand,
  signal?: AbortSignal,
): Promise<ArrayBuffer | null> {
  try {
    const audioPath = join(dir, "audio.ogg");
    await run(
      "ffmpeg",
      [
        "-v",
        "error",
        "-y",
        "-i",
        videoPath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "libopus",
        "-b:a",
        "24k",
        audioPath,
      ],
      { timeoutMs: 60_000, signal },
    );
    const bytes = await readFile(audioPath);
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    );
  } catch (error) {
    console.error(
      "[video] не смог извлечь звук:",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

async function transcribeAudio(audio: ArrayBuffer): Promise<string> {
  const mode = (process.env.TRANSCRIBE_PROVIDER ?? "auto").trim().toLowerCase();
  if (mode === "off") return "";
  try {
    return (await transcribe(audio)).trim();
  } catch (error) {
    console.error(
      "[video] штатная транскрипция не удалась:",
      error instanceof Error ? error.message : String(error),
    );
  }
  // Deepgram из РФ может быть недоступен; та же GigaChat-модель расшифрует ogg/opus.
  if (
    mode !== "gigachat" &&
    (process.env.MODEL_PROVIDER ?? "gigachat") === "gigachat" &&
    (process.env.GIGACHAT_API_KEY ?? "").trim()
  ) {
    try {
      const result = await transcribeGigachat(audio);
      try {
        recordVisionUsage(
          `${resolveModelProvider().model}#transcribe`,
          result.tokens === null
            ? null
            : {
                in: result.tokens.in,
                out: result.tokens.out,
                cacheRead: 0,
                cacheWrite: 0,
              },
        );
      } catch {
        /* учёт расхода не должен отнимать расшифровку */
      }
      return result.text.trim();
    } catch (error) {
      console.error(
        "[video] GigaChat-транскрипция не удалась:",
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  return "";
}

export type WatchVideoOptions = {
  signal?: AbortSignal;
  run?: RunCommand;
  describe?: typeof describeImage;
  transcribeAudio?: (audio: ArrayBuffer) => Promise<string>;
};

export type WatchVideoResult = {
  report: string;
  url: string;
  title: string;
  uploader: string;
  durationSec: number;
  hasFrames: boolean;
  hasTranscript: boolean;
};

const CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX = 16;
const reportCache = new Map<string, { at: number; result: WatchVideoResult }>();
const pendingVideos = new Map<string, Promise<WatchVideoResult>>();
let watchQueue: Promise<void> = Promise.resolve();

function cachedReport(url: string): WatchVideoResult | null {
  const hit = reportCache.get(url);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    reportCache.delete(url);
    return null;
  }
  return hit.result;
}

function rememberReport(url: string, result: WatchVideoResult): void {
  reportCache.delete(url);
  reportCache.set(url, { at: Date.now(), result });
  while (reportCache.size > CACHE_MAX) {
    const oldest = reportCache.keys().next().value;
    if (oldest === undefined) break;
    reportCache.delete(oldest);
  }
}

/** Один тяжёлый разбор видео за раз: дешёвый VPS не захлёбывается от параллельных ffmpeg. */
function enqueueVideo<T>(task: () => Promise<T>): Promise<T> {
  const run = watchQueue.then(task, task);
  watchQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function watchVideo(
  url: string,
  options: WatchVideoOptions = {},
): Promise<WatchVideoResult> {
  if (!isVideoUrl(url))
    return Promise.reject(
      new VideoWatchError("Ссылка не похожа на видео TikTok или YouTube"),
    );
  // Кэш и очередь — только для боевого пути с реальными зависимостями.
  if (options.run || options.describe || options.transcribeAudio)
    return watchVideoUncached(url, options);
  const key = url.trim();
  const hit = cachedReport(key);
  if (hit) return Promise.resolve(hit);
  const inFlight = pendingVideos.get(key);
  if (inFlight) return inFlight;
  const job = enqueueVideo(() => watchVideoUncached(url, options))
    .then((result) => {
      rememberReport(key, result);
      return result;
    })
    .finally(() => {
      pendingVideos.delete(key);
    });
  pendingVideos.set(key, job);
  return job;
}

async function watchVideoUncached(
  url: string,
  options: WatchVideoOptions = {},
): Promise<WatchVideoResult> {
  const run = options.run ?? runExecFile;
  const describe = options.describe ?? describeImage;
  const transcribeFn = options.transcribeAudio ?? transcribeAudio;
  const signal = options.signal;

  const info = await fetchVideoInfo(url, run, signal);
  if (info.durationSec > MAX_DURATION_SEC)
    throw new VideoWatchError(
      `Видео длится ${Math.round(info.durationSec)} с — это дольше лимита ${MAX_DURATION_SEC} с на просмотр`,
    );

  const dir = await mkdtemp(join(tmpdir(), "iva-video-"));
  try {
    const videoPath = await downloadVideo(url, dir, run, signal);
    const durationSec =
      info.durationSec > 0
        ? info.durationSec
        : await probeDuration(videoPath, run, signal);

    // Звук извлекаем, пока vision-модель читает кадры: меньше общее время ответа.
    const audioPromise = makeAudio(videoPath, dir, run, signal);
    let frames = "";
    try {
      frames = await (async () => {
        const sheetPath = join(dir, "frames.jpg");
        const interval = frameIntervalSeconds(durationSec).toFixed(2);
        await run(
          "ffmpeg",
          [
            "-v",
            "error",
            "-y",
            "-i",
            videoPath,
            "-vf",
            `fps=1/${interval},scale=${FRAME_WIDTH}:-2,tile=4x4`,
            "-frames:v",
            "1",
            sheetPath,
          ],
          { timeoutMs: 60_000, signal },
        );
        const bytes = await readFile(sheetPath);
        const buffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        );
        return (await describe(buffer, "image/jpeg", FRAME_PROMPT)).trim();
      })();
    } catch (error) {
      console.error(
        "[video] не смог разобрать кадры:",
        error instanceof Error ? error.message : String(error),
      );
    }

    const audio = await audioPromise;
    const transcript = audio ? await transcribeFn(audio) : "";

    const report = formatVideoReport({
      url: info.webpageUrl,
      title: info.title,
      uploader: info.uploader,
      durationSec,
      description: info.description,
      transcript,
      frames,
    });
    return {
      report,
      url: info.webpageUrl,
      title: info.title,
      uploader: info.uploader,
      durationSec,
      hasFrames: frames.length > 0,
      hasTranscript: transcript.length > 0,
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
