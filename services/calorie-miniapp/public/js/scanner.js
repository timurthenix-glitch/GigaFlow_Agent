/*
 * Сканер штрихкодов «Питания»: локальный @zxing/library (vendor) без сети и WASM.
 *
 * Камеру и кадры контролируем сами: getUserMedia → <video> → offscreen canvas
 * в разрешении камеры → ZXing. Раньше html5-qrcode рисовал кадр в canvas
 * размером с CSS-область предпросмотра (≈354×266 на телефоне): от EAN-13
 * оставалось ~1 px на модуль, и он не читался. Здесь canvas повторяет кадр
 * камеры (до 1280 px по длинной стороне), а декодер получает TRY_HARDER.
 */

const SCANNER_VENDOR_URL = "./assets/vendor/zxing-library.min.js";
// Те же форматы, что и раньше: EAN-13, EAN-8, UPC-A/E, Code 128/39.
const SCAN_FORMAT_NAMES = [
  "EAN_13",
  "EAN_8",
  "UPC_A",
  "UPC_E",
  "CODE_128",
  "CODE_39",
];

// Целевой темп опроса: не чаще ~25 кадров/с; декодирование идёт последовательно,
// поэтому на медленном устройстве темп сам снижается без накопления очереди.
const SCAN_INTERVAL_MS = 40;
// Больше 1280 px по длинной стороне не нужно: это только замедляет JS-декодер.
const MAX_FRAME_EDGE = 1280;
// Фото с телефона могут быть 12–48 Мп; для разбора штрихкода хватает 2000 px.
const MAX_PHOTO_EDGE = 2000;

let vendorPromise = null;
let activeSession = null;
let generation = 0;

function zxing() {
  return typeof window !== "undefined" ? window.ZXing : undefined;
}

function scannerFormats() {
  const lib = zxing();
  return SCAN_FORMAT_NAMES.map((name) => lib?.BarcodeFormat?.[name]).filter(
    (value) => value !== undefined,
  );
}

function decoderHints(lib) {
  const hints = new Map();
  hints.set(lib.DecodeHintType.POSSIBLE_FORMATS, scannerFormats());
  hints.set(lib.DecodeHintType.TRY_HARDER, true);
  return hints;
}

function toBarcodeDigits(text) {
  const digits = String(text ?? "").replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 14 ? digits : "";
}

function decodeCanvas(lib, canvas, hints, binarizers) {
  for (const Binarizer of binarizers) {
    if (typeof Binarizer !== "function") continue;
    try {
      const source = new lib.HTMLCanvasElementLuminanceSource(canvas);
      const bitmap = new lib.BinaryBitmap(new Binarizer(source));
      // MultiFormatOneDReader вместо MultiFormatReader: в @zxing/library 0.23
      // MultiFormatReader на каждый «пустой» кадр пишет console.warn про
      // non-ReaderException (NotFoundException у него не наследует
      // ReaderException). Нам нужны только 1D-форматы, поэтому берём их
      // напрямую — тот же набор EAN/UPC/Code 128/Code 39, но без шума.
      const reader = new lib.MultiFormatOneDReader(hints);
      const result = reader.decode(bitmap, hints);
      const digits = toBarcodeDigits(result?.getText?.());
      if (digits) return digits;
    } catch {
      /* Этот бинаризатор/кадр не нашёл код — пробуем следующий. */
    }
  }
  return "";
}

function binarizerPair(lib, swap) {
  const pair = [lib.HybridBinarizer, lib.GlobalHistogramBinarizer];
  return swap ? [pair[1], pair[0]] : pair;
}

function drawFrame(context, canvas, source, width, height) {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.drawImage(source, 0, 0, width, height);
}

export function loadScannerVendor() {
  if (zxing()?.MultiFormatReader) return Promise.resolve();
  if (!vendorPromise) {
    vendorPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCANNER_VENDOR_URL;
      script.async = true;
      script.onload = () => {
        if (zxing()?.MultiFormatReader) {
          resolve();
          return;
        }
        vendorPromise = null;
        script.remove?.();
        reject(new Error("Не получилось загрузить сканер штрихкодов."));
      };
      script.onerror = () => {
        vendorPromise = null;
        script.remove?.();
        reject(new Error("Не получилось загрузить сканер штрихкодов."));
      };
      document.head.appendChild(script);
    });
  }
  return vendorPromise;
}

function destroySession(session) {
  if (!session) return;
  session.stopped = true;
  if (session.timer) {
    clearTimeout(session.timer);
    session.timer = 0;
  }
  const { video, stream, canvas, container } = session;
  if (video) {
    try {
      video.pause();
    } catch {
      /* видео могло быть уже удалено */
    }
    try {
      video.srcObject = null;
    } catch {
      /* ignore */
    }
    try {
      if (video.parentNode === container) container.removeChild(video);
    } catch {
      /* DOM мог быть уже перерисован */
    }
  }
  try {
    stream?.getTracks?.().forEach((track) => {
      try {
        track.stop();
      } catch {
        /* трек уже остановлен */
      }
    });
  } catch {
    /* ignore */
  }
  if (canvas) {
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      /* ignore */
    }
  }
}

export async function stopScanner() {
  generation += 1;
  const session = activeSession;
  activeSession = null;
  if (session) destroySession(session);
}

function scheduleFrame(session, delay) {
  if (session.stopped || activeSession !== session) return;
  session.timer = setTimeout(
    () => {
      session.timer = 0;
      scanFrame(session);
    },
    Math.max(0, delay),
  );
}

function scanFrame(session) {
  if (session.stopped || activeSession !== session) return;
  const startedAt = Date.now();
  let detected = "";
  try {
    const { video, canvas, context } = session;
    const videoWidth = video.videoWidth;
    const videoHeight = video.videoHeight;
    if (videoWidth > 0 && videoHeight > 0 && video.readyState >= 2 && context) {
      const scale = Math.min(
        1,
        MAX_FRAME_EDGE / Math.max(videoWidth, videoHeight),
      );
      const width = Math.max(1, Math.round(videoWidth * scale));
      const height = Math.max(1, Math.round(videoHeight * scale));
      drawFrame(context, canvas, video, width, height);
      const lib = zxing();
      const swap = session.frameIndex % 2 === 1;
      session.frameIndex += 1;
      detected = decodeCanvas(
        lib,
        canvas,
        session.hints,
        binarizerPair(lib, swap),
      );
    }
  } catch {
    /* Единичный сбой кадра не должен останавливать сканирование. */
  }
  if (session.stopped || activeSession !== session) return;
  if (detected) {
    // Один штрихкод — один колбэк. Камеру гасим до вызова приложения, чтобы
    // повторные кадры не вызвали onCode ещё раз, пока идёт поиск продукта.
    const callback = session.onCode;
    activeSession = null;
    destroySession(session);
    try {
      callback?.(detected);
    } catch {
      /* ошибки обработчика кода не должны всплывать в цикл сканирования */
    }
    return;
  }
  scheduleFrame(session, SCAN_INTERVAL_MS - (Date.now() - startedAt));
}

export async function startScanner(elementId, onCode) {
  await loadScannerVendor();
  await stopScanner();
  const lib = zxing();
  const container = document.getElementById(elementId);
  if (!container) throw new Error("Не найден контейнер для камеры.");
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error("Камера недоступна в этом браузере.");
    error.name = "NotSupportedError";
    throw error;
  }

  const video = document.createElement("video");
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute("muted", "");
  video.setAttribute("playsinline", "");
  video.setAttribute("autoplay", "");

  const canvas = document.createElement("canvas");
  const session = {
    id: generation,
    container,
    video,
    canvas,
    context: canvas.getContext("2d", { willReadFrequently: true }),
    hints: decoderHints(lib),
    onCode,
    stream: null,
    timer: 0,
    stopped: false,
    frameIndex: 0,
  };
  activeSession = session;
  container.replaceChildren(video);

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        // Просим камеру дать нормальное разрешение: на 640×480 EAN-13 у края
        // кадра уже на пределе читаемости, а идеальные ограничения не ломают
        // устройства, которые умеют только меньше.
        width: { ideal: 1280 },
        height: { ideal: 960 },
        frameRate: { ideal: 30 },
      },
    });
  } catch (error) {
    if (activeSession === session) activeSession = null;
    destroySession(session);
    throw error;
  }
  if (
    session.stopped ||
    activeSession !== session ||
    session.id !== generation
  ) {
    // Камеру успели закрыть, пока пользователь отвечал на запрос доступа.
    try {
      stream.getTracks().forEach((track) => track.stop());
    } catch {
      /* ignore */
    }
    destroySession(session);
    return;
  }
  session.stream = stream;
  video.srcObject = stream;
  try {
    await video.play();
  } catch (error) {
    if (activeSession === session) activeSession = null;
    destroySession(session);
    const wrapped = new Error(
      String(error?.message || "Не получилось запустить камеру."),
    );
    wrapped.name = error?.name || "NotReadableError";
    throw wrapped;
  }
  if (
    session.stopped ||
    activeSession !== session ||
    session.id !== generation
  ) {
    destroySession(session);
    return;
  }
  scheduleFrame(session, 0);
}

export async function scanBarcodeFromImage(file) {
  await loadScannerVendor();
  const lib = zxing();
  if (!lib?.MultiFormatReader || !file) return "";
  let image = null;
  let objectUrl = "";
  try {
    if (typeof createImageBitmap === "function") {
      try {
        image = await createImageBitmap(file);
      } catch {
        image = null;
      }
    }
    if (!image) {
      objectUrl = URL.createObjectURL(file);
      image = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () =>
          reject(new Error("Не получилось открыть изображение."));
        img.src = objectUrl;
      });
    }
    const width = image.width || image.naturalWidth || 0;
    const height = image.height || image.naturalHeight || 0;
    if (!width || !height) return "";

    const hints = decoderHints(lib);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return "";

    const attempt = (targetWidth, targetHeight) => {
      drawFrame(context, canvas, image, targetWidth, targetHeight);
      return decodeCanvas(lib, canvas, hints, [
        lib.HybridBinarizer,
        lib.GlobalHistogramBinarizer,
      ]);
    };

    const longEdge = Math.max(width, height);
    const cappedScale = Math.min(1, MAX_PHOTO_EDGE / longEdge);
    const cappedWidth = Math.max(1, Math.round(width * cappedScale));
    const cappedHeight = Math.max(1, Math.round(height * cappedScale));
    const digits = attempt(cappedWidth, cappedHeight);
    if (digits) return digits;
    // Очень большие фото: если в уменьшенной копии код не разобрался,
    // пробуем исходное разрешение (медленнее, но фото — не поток кадров).
    if (cappedScale < 1) return attempt(width, height);
    return "";
  } catch {
    return "";
  } finally {
    try {
      image?.close?.();
    } catch {
      /* ignore */
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export function friendlyCameraError(error) {
  const name = error?.name ?? "";
  const message = String(error?.message ?? error ?? "");
  const combined = `${name} ${message}`;
  if (/NotAllowed|Permission|denied/i.test(combined)) {
    return "Нет доступа к камере. Разрешите её в настройках Telegram или введите штрихкод вручную.";
  }
  if (
    /NotFound|DevicesNotFound|no camera|Requested device not found/i.test(
      combined,
    )
  ) {
    return "Камера не найдена. Введите цифры штрихкода вручную или загрузите фото упаковки.";
  }
  if (
    /NotReadable|TrackStart|Could not start video|NotSupported/i.test(combined)
  ) {
    return "Камера сейчас недоступна. Введите штрихкод вручную или загрузите фото упаковки.";
  }
  if (/secure|https/i.test(message)) return "Камера доступна только по HTTPS.";
  return "Не получилось включить камеру. Введите штрихкод вручную или загрузите фото упаковки.";
}
