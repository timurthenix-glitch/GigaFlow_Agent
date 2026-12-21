let vendorPromise = null;
let cameraScanner = null;
let scanning = false;
let generation = 0;

function library() {
  return window.__Html5QrcodeLibrary__ ?? window;
}

function scannerFormats() {
  const lib = library();
  const names = ["EAN_13", "EAN_8", "UPC_A", "UPC_E", "CODE_128", "CODE_39"];
  return names
    .map((name) => lib.Html5QrcodeSupportedFormats?.[name])
    .filter((value) => value !== undefined);
}

export function loadScannerVendor() {
  if (library().Html5Qrcode) return Promise.resolve();
  if (!vendorPromise) {
    vendorPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./assets/vendor/html5-qrcode.min.js";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        vendorPromise = null;
        reject(new Error("Не получилось загрузить сканер штрихкодов."));
      };
      document.head.appendChild(script);
    });
  }
  return vendorPromise;
}

export async function stopScanner() {
  const scanner = cameraScanner;
  cameraScanner = null;
  scanning = false;
  generation += 1;
  if (!scanner) return;
  try {
    if (scanner.isScanning) await scanner.stop();
  } catch {
    /* камера уже остановлена */
  }
  try {
    scanner.clear();
  } catch {
    /* DOM мог быть уже перерисован */
  }
}

export async function startScanner(elementId, onCode) {
  await loadScannerVendor();
  await stopScanner();
  const lib = library();
  const scanner = new lib.Html5Qrcode(elementId, {
    formatsToSupport: scannerFormats(),
    verbose: false,
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
  const currentGeneration = generation;
  cameraScanner = scanner;
  scanning = true;
  try {
    await scanner.start(
      { facingMode: "environment" },
      {
        fps: 10,
        disableFlip: false,
        aspectRatio: 1.333,
        videoConstraints: { facingMode: { ideal: "environment" } },
      },
      (decodedText) => {
        if (!scanning || currentGeneration !== generation) return;
        const digits = String(decodedText ?? "").replace(/\D/g, "");
        if (digits.length >= 8 && digits.length <= 14) onCode(digits);
      },
      () => {
        /* Промежуточные неудачные кадры — нормальная работа сканера. */
      },
    );
  } catch (error) {
    if (currentGeneration === generation) {
      scanning = false;
      if (cameraScanner === scanner) cameraScanner = null;
      try {
        scanner.clear();
      } catch {
        /* ignore */
      }
    }
    throw error;
  }
}

export async function scanBarcodeFromImage(file) {
  await loadScannerVendor();
  const lib = library();
  const scanner = new lib.Html5Qrcode("barcode-file-reader", {
    formatsToSupport: scannerFormats(),
    verbose: false,
  });
  try {
    const decoded = await scanner.scanFile(file, false);
    return String(decoded ?? "").replace(/\D/g, "");
  } finally {
    try {
      scanner.clear();
    } catch {
      /* ignore */
    }
  }
}

export function friendlyCameraError(error) {
  const name = error?.name ?? "";
  const message = String(error?.message ?? error ?? "");
  const combined = `${name} ${message}`;
  if (/NotAllowed|Permission|denied/i.test(combined)) {
    return "Нет доступа к камере. Разрешите её в настройках Telegram или введите штрихкод вручную.";
  }
  if (/NotFound|DevicesNotFound|no camera|Requested device not found/i.test(combined)) {
    return "Камера не найдена. Введите цифры штрихкода вручную или загрузите фото упаковки.";
  }
  if (/NotReadable|TrackStart|Could not start video|NotSupported/i.test(combined)) {
    return "Камера сейчас недоступна. Введите штрихкод вручную или загрузите фото упаковки.";
  }
  if (/secure|https/i.test(message)) return "Камера доступна только по HTTPS.";
  return "Не получилось включить камеру. Введите штрихкод вручную или загрузите фото упаковки.";
}
