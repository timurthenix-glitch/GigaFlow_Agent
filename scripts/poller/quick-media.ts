import { showWeather } from "./weather.ts";
type Send = (
  method: string,
  body: Record<string, unknown>,
) => Promise<{ ok?: boolean }>;
const pending = new Map<number, { kind: "weather" | "cover"; until: number; daily: boolean }>();

export async function quickMedia(
  id: number,
  text: string,
  send: Send,
  replyText = "",
) {
  const waiting = pending.get(id);
  pending.delete(id);
  const previous =
    waiting && waiting.until > Date.now() ? waiting.kind : undefined;
  const daily = /завтра|(?:3|три) дня/iu.test(text) ||
    (previous === "weather" && !text.startsWith("/") && waiting?.daily === true);
  const weather =
    /^\/weather(?:@\w+)?(?:\s|$)/i.test(text) ||
    (/погод[ауыеой]|прогноз погоды/iu.test(text) && !text.startsWith("/"));
  const cover =
    /^\/cover(?:\s|$)/i.test(text) ||
    (/обло[жк]|превью|миниатюр/iu.test(text) &&
      /юту[бп]|ютьюб|youtu|видео/iu.test(text + " " + replyText));
  const say = async (body: string) =>
    (await send("sendMessage", { chat_id: id, text: body })).ok === true;
  const ask = (kind: "weather" | "cover", question: string) => {
    pending.set(id, { kind, until: Date.now() + 120000, daily });
    return say(question);
  };
  if (cover || (previous === "cover" && !weather && /youtu/i.test(text))) {
    const link = (text + " " + replyText).match(
      /(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtu\.be|youtube\.com)\/[^\s]+/i,
    )?.[0];
    if (!link) return ask("cover", "Пришли ссылку на видео YouTube.");
    const url = new URL(/^http/i.test(link) ? link : "https://" + link);
    const video =
      url.hostname === "youtu.be"
        ? url.pathname.slice(1)
        : url.searchParams.get("v") ||
          url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/)?.[1];
    if (!video || !/^[\w-]{11}$/.test(video))
      return say("Не распознал ссылку. Пришли /cover и ссылку на видео.");
    const base = "https://i.ytimg.com/vi/" + video + "/";
    for (const size of ["maxresdefault", "hqdefault"]) {
      if (
        (await send("sendPhoto", { chat_id: id, photo: base + size + ".jpg" }))
          .ok
      )
        return true;
    }
    return say("Открыть обложку: " + base + "hqdefault.jpg");
  }
  if (!weather && !(previous === "weather" && /^[\p{L} -]{2,45}$/u.test(text)))
    return false;
  const query = weather
    ? text.match(
        /(?:^\/weather(?:@\w+)?\s+|\s(?:в|во|для)\s+|погод[ауы]\s+)(.+)/iu,
      )?.[1] || ""
    : text;
  const city = query
    .replace(
      /(?:^|\s)(?:на (?:сегодня|завтра|(?:3|три) дня)|сегодня|сейчас|завтра|по часам|виджет|сделай|покажи|пожалуйста)(?=[\s,.!?]|$)/giu,
      " ",
    )
    .replace(/[?!.,]+$/g, "")
    .trim()
    .replace(/^(?:в|во|для)\s+/iu, "")
    .trim();
  if (!city || city.length > 80)
    return ask("weather", "Для какого города показать погоду?");
  try {
    const view = daily ? "days" : "hours";
    if (await showWeather(id, city, send, view)) return true;
    return ask("weather", "Не нашёл город. Как он называется?");
  } catch {
    return say("Не удалось загрузить прогноз. Попробуй /weather позже.");
  }
}
