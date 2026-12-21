import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import test from "node:test";
import {
  formatVideoReport,
  frameIntervalSeconds,
  isVideoUrl,
  parseVideoInfo,
  watchVideo,
  type RunCommand,
} from "./video-watch.ts";

await test("isVideoUrl узнаёт ссылки на ролики TikTok и YouTube", () => {
  for (const url of [
    "https://www.tiktok.com/t/ZT5tp8SuQ/",
    "https://vm.tiktok.com/ZMabc123/",
    "https://www.tiktok.com/@magerdev1/video/7708558156506434848",
    "https://www.tiktok.com/@user/photo/12345",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtube.com/shorts/abc123",
    "https://m.youtube.com/live/abc123",
  ])
    assert.equal(isVideoUrl(url), true, url);
  for (const url of [
    "https://www.tiktok.com/@magerdev1",
    "https://www.youtube.com/",
    "https://www.youtube.com/playlist?list=PL123",
    "https://github.com/x4rto0o/dotwave",
    "https://example.com/watch?v=abc",
    "not a url",
  ])
    assert.equal(isVideoUrl(url), false, url);
});

await test("parseVideoInfo вытаскивает метаданные из вывода yt-dlp", () => {
  const info = parseVideoInfo(
    'warning: something\n{"title":"TikTok video #1","uploader":"magerdev1","duration":86.2,"description":"","webpage_url":"https://www.tiktok.com/@magerdev1/video/1"}\n',
    "https://www.tiktok.com/t/short/",
  );
  assert.deepEqual(info, {
    title: "TikTok video #1",
    uploader: "magerdev1",
    durationSec: 86.2,
    description: "",
    webpageUrl: "https://www.tiktok.com/@magerdev1/video/1",
  });
  assert.throws(
    () => parseVideoInfo("no json", "https://youtu.be/x"),
    /нечитаемые/u,
  );
});

await test("frameIntervalSeconds растягивает до 8 кадров и не опускается ниже секунды", () => {
  assert.equal(frameIntervalSeconds(86.2), 86.2 / 8);
  assert.equal(frameIntervalSeconds(5), 1);
  assert.equal(frameIntervalSeconds(0), 12 / 8);
});

await test("formatVideoReport кладёт в отчёт ссылку, расшифровку и кадры", () => {
  const report = formatVideoReport({
    url: "https://github.com/janestreet/agent_skills",
    title: "TikTok video #1",
    uploader: "magerdev1",
    durationSec: 86.2,
    description: "",
    transcript: "Jane Street выпустила бесплатный скилл Socratic Tutor.",
    frames: "Кадр 1: github.com/janestreet/agent_skills",
  });
  assert.match(report, /Автор: magerdev1/u);
  assert.match(report, /Длительность: 86 с/u);
  assert.match(report, /Расшифровка аудио:\nJane Street/u);
  assert.match(report, /github\.com\/janestreet\/agent_skills/u);

  const empty = formatVideoReport({
    url: "https://youtu.be/x",
    title: "",
    uploader: "",
    durationSec: 0,
    description: "",
    transcript: "",
    frames: "",
  });
  assert.match(empty, /Видео: без названия/u);
  assert.match(empty, /Расшифровка аудио: недоступна/u);
  assert.match(empty, /Кадры: не удалось получить описание/u);
});

await test("watchVideo проходит путь видео: метаданные → файл → кадры → звук", async () => {
  const calls: string[] = [];
  const run: RunCommand = (command, args) => {
    calls.push([command, ...args].join(" "));
    const ok = (stdout = "") => Promise.resolve({ stdout, stderr: "" });
    if (command === "yt-dlp" && args[0] === "--version")
      return ok("2026.12.12\n");
    if (command === "yt-dlp" && args.includes("--dump-single-json"))
      return ok(
        JSON.stringify({
          title: "TikTok video #7708558156506434848",
          uploader: "magerdev1",
          duration: 86.2,
          description: "",
          webpage_url:
            "https://www.tiktok.com/@magerdev1/video/7708558156506434848",
        }),
      );
    if (command === "yt-dlp") {
      const template = args[args.indexOf("-o") + 1] ?? "";
      return writeFile(template.replace("%(ext)s", "mp4"), "fake-video").then(
        () => ({
          stdout: "",
          stderr: "",
        }),
      );
    }
    if (command === "ffmpeg") {
      const output = args[args.length - 1] ?? "";
      const body = args.includes("libopus") ? "fake-ogg" : "fake-jpeg";
      return writeFile(output, body).then(() => ({ stdout: "", stderr: "" }));
    }
    return Promise.reject(new Error(`unexpected command: ${command}`));
  };
  let seenMime = "";
  let seenQuestion = "";
  const result = await watchVideo("https://www.tiktok.com/t/ZT5tp8SuQ/", {
    run,
    describe: (_bytes, mime, question) => {
      seenMime = mime ?? "";
      seenQuestion = question ?? "";
      return Promise.resolve("Кадр 1: github.com/janestreet/agent_skills");
    },
    transcribeAudio: () => Promise.resolve("В ролике рассказывают про скилл."),
  });

  assert.equal(seenMime, "image/jpeg");
  assert.match(seenQuestion, /выпиши весь видимый на экране текст/u);
  assert.equal(result.hasFrames, true);
  assert.equal(result.hasTranscript, true);
  assert.equal(result.uploader, "magerdev1");
  assert.match(result.report, /github\.com\/janestreet\/agent_skills/u);
  assert.match(result.report, /В ролике рассказывают про скилл/u);
  assert.match(result.report, /Длительность: 86 с/u);
  assert.ok(calls.some((line) => line.includes("--dump-single-json")));
  assert.ok(calls.some((line) => line.includes("tile=4x2")));
  assert.ok(calls.some((line) => line.includes("libopus")));
});

await test("watchVideo отклоняет не-видео и слишком длинные ролики", async () => {
  await assert.rejects(
    () => watchVideo("https://example.com/page"),
    /не похожа на видео/u,
  );
  const run: RunCommand = (command, args) => {
    if (command === "yt-dlp" && args[0] === "--version")
      return Promise.resolve({ stdout: "x", stderr: "" });
    return Promise.resolve({
      stdout: JSON.stringify({ title: "long", duration: 1000 }),
      stderr: "",
    });
  };
  await assert.rejects(
    () => watchVideo("https://youtu.be/long", { run }),
    /дольше лимита/u,
  );
});
