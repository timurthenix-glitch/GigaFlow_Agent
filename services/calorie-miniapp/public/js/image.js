function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Не получилось открыть изображение. Попробуйте другой снимок."));
    image.src = url;
  });
}

function looksLikeImage(file) {
  if (file.type && file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|heic|heif|gif|bmp|avif)$/i.test(file.name ?? "");
}

/**
 * Готовит фото для GigaChat: уменьшает до 1280 px по длинной стороне, поворачивает
 * по EXIF (браузер делает это сам), переводит в JPEG и следит, чтобы base64 влез в лимит.
 */
export async function compressImage(file, { maxSide = 1280, quality = 0.84, maxBytes = 15 * 1024 * 1024 } = {}) {
  if (!file) throw new Error("Файл не выбран.");
  if (!looksLikeImage(file)) throw new Error("Это не похоже на фотографию. Выберите снимок блюда.");
  if (file.size > maxBytes) throw new Error("Фото больше 15 МБ. Выберите снимок поменьше.");

  let source = null;
  let objectUrl = "";
  try {
    if ("createImageBitmap" in window) {
      try {
        source = await createImageBitmap(file);
      } catch {
        source = null;
      }
    }
    if (!source) {
      objectUrl = URL.createObjectURL(file);
      source = await loadImage(objectUrl);
    }
    const width = source.width || source.naturalWidth;
    const height = source.height || source.naturalHeight;
    if (!width || !height) throw new Error("Не получилось открыть изображение. Попробуйте другой снимок.");

    const scale = Math.min(1, maxSide / Math.max(width, height));
    const outWidth = Math.max(1, Math.round(width * scale));
    const outHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = outWidth;
    canvas.height = outHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Браузер не смог обработать фото. Попробуйте другой снимок.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, outWidth, outHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, outWidth, outHeight);

    let currentQuality = quality;
    let dataUrl = canvas.toDataURL("image/jpeg", currentQuality);
    while (dataUrl.length > 5_700_000 && currentQuality > 0.4) {
      currentQuality -= 0.1;
      dataUrl = canvas.toDataURL("image/jpeg", currentQuality);
    }
    if (dataUrl.length > 6_000_000) {
      throw new Error("Фото получилось слишком тяжёлым. Выберите снимок поменьше.");
    }
    return { dataUrl, width: outWidth, height: outHeight, quality: currentQuality };
  } finally {
    if (source && typeof source.close === "function") source.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
