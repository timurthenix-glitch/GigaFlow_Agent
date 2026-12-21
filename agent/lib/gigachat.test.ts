import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  functionResultContent,
  fromGigachatChunk,
  fromGigachatResponse,
  gigachatBasicKey,
  gigachatConfig,
  gigachatEndpoint,
  gigachatFetch,
  invalidateGigachatToken,
  toGigachatBody,
} from "./gigachat.ts";

// Перевод диалектов OpenAI ↔ GigaChat и провод gigachatFetch: авторизация, ретраи,
// стрим. Всё на подставном fetch — сеть тесты не трогают.

describe("gigachatBasicKey", () => {
  test("готовый ключ кабинета проходит как есть", () => {
    const ready = Buffer.from("cid:csecret").toString("base64");
    assert.equal(gigachatBasicKey(ready), ready);
  });

  test("пара id:secret кодируется в Base64", () => {
    assert.equal(
      gigachatBasicKey("cid:csecret"),
      Buffer.from("cid:csecret").toString("base64"),
    );
  });

  test("пустой ключ остаётся пустым", () => {
    assert.equal(gigachatBasicKey(""), "");
  });
});

describe("gigachatEndpoint", () => {
  test("собирает https-адрес и отказывает http", () => {
    const url = gigachatEndpoint("https://api.test.local/v1", "/files");
    assert.equal(String(url), "https://api.test.local/v1/files");
    assert.throws(() => gigachatEndpoint("http://api.test.local/v1", "/files"));
  });
});

describe("functionResultContent", () => {
  test("строка-JSON проходит без заверта", () => {
    assert.equal(functionResultContent('{"ok":true}'), '{"ok":true}');
  });

  test("простая строка и нестрока заворачиваются в объект", () => {
    assert.equal(functionResultContent("записано"), '{"result":"записано"}');
    assert.equal(functionResultContent(42), '{"result":42}');
  });
});

describe("toGigachatBody", () => {
  const noUpload = async () => null;

  test("tools → functions, tool_choice → function_call", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [{ role: "user", content: "привет" }],
        tools: [
          {
            type: "function",
            function: {
              name: "read_file",
              description: "читает файл",
              parameters: { type: "object", properties: {} },
              strict: true,
            },
          },
        ],
        tool_choice: "auto",
      },
      noUpload,
    );
    assert.deepEqual(out.functions, [
      {
        name: "read_file",
        description: "читает файл",
        parameters: { type: "object", properties: {} },
      },
    ]);
    assert.equal(out.function_call, "auto");
    assert.equal(out.tools, undefined);
    assert.equal(out.tool_choice, undefined);
  });

  test("белый список: неподдерживаемые поля не едут", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [],
        stream_options: { include_usage: true },
        parallel_tool_calls: true,
        reasoning_effort: "high",
        response_format: { type: "json_object" },
        stream: true,
      },
      noUpload,
    );
    assert.equal(out.stream_options, undefined);
    assert.equal(out.parallel_tool_calls, undefined);
    assert.equal(out.reasoning_effort, undefined);
    assert.equal(out.response_format, undefined);
    assert.equal(out.stream, true);
  });

  test("role tool → role function с именем и строкой-JSON", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          { role: "user", content: "погода?" },
          {
            role: "assistant",
            tool_calls: [
              {
                id: "call_abc",
                type: "function",
                function: { name: "weather", arguments: '{"city":"Москва"}' },
              },
            ],
          },
          {
            role: "tool",
            tool_call_id: "call_abc",
            content: '{"temp":20}',
          },
        ],
      },
      noUpload,
    );
    assert.deepEqual(out.messages, [
      { role: "user", content: "погода?" },
      // functions_state_id в карте нет — поле не ставится.
      {
        role: "assistant",
        content: "",
        function_call: { name: "weather", arguments: { city: "Москва" } },
      },
      { role: "function", name: "weather", content: '{"temp":20}' },
    ]);
  });

  test("assistant с tool_call подхватывает functions_state_id из карты", async () => {
    // Регистрируем id → stateId через перевод ответа (как в живом ходе).
    const answer = fromGigachatResponse({
      choices: [
        {
          message: {
            role: "assistant",
            content: "",
            function_call: { name: "weather", arguments: { city: "Орёл" } },
            functions_state_id: "st-1",
          },
          finish_reason: "function_call",
          index: 0,
        },
      ],
    });
    const callId = (
      ((answer.choices as Array<Record<string, any>>)[0]).message
        .tool_calls as Array<Record<string, any>>
    )[0].id as string;

    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          {
            role: "assistant",
            tool_calls: [
              {
                id: callId,
                type: "function",
                function: { name: "weather", arguments: '{"city":"Орёл"}' },
              },
            ],
          },
        ],
      },
      noUpload,
    );
    const assistant = (out.messages as Array<Record<string, any>>)[0];
    assert.equal(assistant.functions_state_id, "st-1");
  });

  test("картинка из image_url уходит в upload и приходит attachments", async () => {
    const dataUrl = `data:image/png;base64,${Buffer.from([1, 2, 3]).toString("base64")}`;
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "что на картинке?" },
              { type: "image_url", image_url: { url: dataUrl } },
            ],
          },
        ],
      },
      async () => "file-42",
    );
    assert.deepEqual(out.messages, [
      { role: "user", content: "что на картинке?", attachments: ["file-42"] },
    ]);
  });

  test("схемы инструментов санитизируются под GigaChat (union → тип)", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [],
        tools: [
          {
            type: "function",
            function: {
              name: "remind",
              description: "",
              parameters: {
                type: "object",
                properties: {
                  due: {
                    anyOf: [
                      { type: "string", description: "когда" },
                      { type: "null" },
                    ],
                  },
                  count: { type: ["integer", "null"], default: 5 },
                  tags: { type: "array", items: { type: "string" } },
                },
                required: ["due"],
                additionalProperties: false,
              },
            },
          },
        ],
      },
      noUpload,
    );
    const fn = (out.functions as Array<Record<string, any>>)[0];
    const props = fn.parameters.properties as Record<string, any>;
    assert.equal(props.due.type, "string");
    assert.equal(props.due.description, "когда");
    assert.equal(props.count.type, "integer");
    assert.equal(props.count.default, undefined);
    assert.deepEqual(props.tags.items, { type: "string" });
    assert.equal(fn.parameters.additionalProperties, undefined);
    assert.deepEqual(fn.parameters.required, ["due"]);
  });

  test("несколько system склеиваются в один первый", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          { role: "system", content: "Правила." },
          { role: "system", content: "Ещё правила." },
          { role: "user", content: "ок" },
        ],
      },
      noUpload,
    );
    const messages = out.messages as Array<Record<string, unknown>>;
    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, "system");
    assert.match(
      String(messages[0].content),
      /^Правила\.\n\nЕщё правила\.\n\nСлужебные дата/u,
    );
    assert.deepEqual(messages[1], { role: "user", content: "ок" });
  });

  test("системная подсказка требует опираться на подпись и проверять ссылки", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          { role: "system", content: "Правила." },
          { role: "user", content: "Дай ссылку на репозиторий" },
        ],
      },
      noUpload,
    );
    const system = String(
      (out.messages as Array<Record<string, unknown>>)[0].content,
    );
    assert.match(system, /Подпись пользователя под фото или файлом/u);
    assert.match(system, /сначала вызови web_fetch/u);
    assert.match(system, /Не выдавай неработающую ссылку/u);
  });

  test("проверенный инструментом репозиторий подставляется в последнюю реплику со ссылкой", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          { role: "system", content: "Правила." },
          { role: "user", content: "Дай ссылку на скачку" },
          {
            role: "assistant",
            tool_calls: [
              {
                id: "call_repo",
                type: "function",
                function: {
                  name: "web_fetch",
                  arguments: '{"url":"https://github.com/x4rt00/dotwave"}',
                },
              },
            ],
          },
          {
            role: "tool",
            tool_call_id: "call_repo",
            content: JSON.stringify({
              error:
                "web_fetch: 404. На GitHub есть репозиторий с похожим названием: https://github.com/x4rto0o/dotwave.",
            }),
          },
          { role: "assistant", content: "Не нашёл." },
          {
            role: "user",
            content:
              "https://www.tiktok.com/t/ZT5tp8SuQ/\n\nДай ссылку из ролика на репозиторий",
          },
        ],
      },
      noUpload,
    );
    const last = (out.messages as Array<Record<string, unknown>>).at(-1)!;
    assert.equal(last.role, "user");
    assert.match(
      String(last.content),
      /инструмент уже находил репозиторий: https:\/\/github\.com\/x4rto0o\/dotwave\./u,
    );
    assert.doesNotMatch(String(last.content), /dotwave\.\./u);
  });

  test("без ссылки в последней реплике найденный репозиторий не навязывается", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          { role: "system", content: "Правила." },
          {
            role: "assistant",
            tool_calls: [
              {
                id: "call_repo2",
                type: "function",
                function: {
                  name: "web_fetch",
                  arguments: '{"url":"https://github.com/x4rt00/dotwave"}',
                },
              },
            ],
          },
          {
            role: "tool",
            tool_call_id: "call_repo2",
            content: JSON.stringify({
              error:
                "web_fetch: 404. https://github.com/x4rto0o/dotwave.",
            }),
          },
          { role: "user", content: "Спасибо, понял" },
        ],
      },
      noUpload,
    );
    const last = (out.messages as Array<Record<string, unknown>>).at(-1)!;
    assert.equal(last.content, "Спасибо, понял");
  });

  test("просьба предложить варианты в личном чате получает подсказку про карточку выбора", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          { role: "system", content: "Правила." },
          {
            role: "user",
            content:
              "<telegram_context>\nchat_type: private\n</telegram_context>\n\nдавай предложи варианты",
          },
        ],
      },
      noUpload,
    );
    const text = String(
      (out.messages as Array<Record<string, unknown>>).at(-1)!.content,
    );
    assert.match(text, /ответь карточкой выбора/u);
    assert.match(text, /<tg-button-row><tg-button type="callback_data"/u);
  });

  test("в группе подсказка про callback-кнопки не добавляется", async () => {
    const out = await toGigachatBody(
      {
        model: "GigaChat-2-Pro",
        messages: [
          { role: "system", content: "Правила." },
          {
            role: "user",
            content:
              "<telegram_context>\nchat_type: group\n</telegram_context>\n\nдавай предложи варианты",
          },
        ],
      },
      noUpload,
    );
    const text = String(
      (out.messages as Array<Record<string, unknown>>).at(-1)!.content,
    );
    assert.doesNotMatch(text, /ответь карточкой выбора/u);
  });
});

describe("fromGigachatResponse / fromGigachatChunk", () => {
  test("function_call → tool_calls, finish_reason → tool_calls", () => {
    const out = fromGigachatResponse({
      choices: [
        {
          message: {
            role: "assistant",
            content: "",
            function_call: {
              name: "weather",
              arguments: { city: "Москва", days: 3 },
            },
            functions_state_id: "st-9",
          },
          finish_reason: "function_call",
          index: 0,
        },
      ],
      usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 },
    });
    const choice = (out.choices as Array<Record<string, any>>)[0];
    assert.equal(choice.finish_reason, "tool_calls");
    const call = choice.message.tool_calls[0];
    assert.equal(call.function.name, "weather");
    assert.deepEqual(JSON.parse(call.function.arguments), {
      city: "Москва",
      days: 3,
    });
    assert.deepEqual(out.usage, {
      prompt_tokens: 12,
      completion_tokens: 5,
      total_tokens: 17,
    });
  });

  test("ответ без function_call проходит как есть", () => {
    const исход = {
      choices: [{ message: { role: "assistant", content: "привет" }, index: 0 }],
    };
    assert.deepEqual(fromGigachatResponse({ ...исход }), исход);
  });

  test("SSE-кусок: function_call в delta → tool_calls одним чанком", () => {
    const out = fromGigachatChunk({
      choices: [
        {
          delta: {
            content: "",
            function_call: { name: "weather", arguments: { city: "Орёл" } },
            functions_state_id: "st-3",
          },
          index: 0,
          finish_reason: "function_call",
        },
      ],
    });
    const choice = (out.choices as Array<Record<string, any>>)[0];
    assert.equal(choice.finish_reason, "tool_calls");
    const call = choice.delta.tool_calls[0];
    assert.equal(call.function.name, "weather");
    assert.deepEqual(JSON.parse(call.function.arguments), { city: "Орёл" });
    assert.equal(choice.delta.function_call, undefined);
  });
});

// --- gigachatFetch на подставном fetch --------------------------------------------------------

type Call = { url: string; init?: RequestInit };

function mockFetch(
  handlers: {
    oauth?: (call: Call) => Response | Promise<Response>;
    chat?: (call: Call) => Response | Promise<Response>;
    other?: (call: Call) => Response | Promise<Response>;
  } = {},
) {
  const calls: Call[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string" ? input : String((input as Request).url);
    const call: Call = { url, init };
    calls.push(call);
    if (url.includes("/oauth")) {
      if (handlers.oauth) return await handlers.oauth(call);
      return Response.json(
        { access_token: "tok-1", expires_at: Date.now() + 30 * 60_000 },
        { headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/chat/completions")) {
      if (handlers.chat) return await handlers.chat(call);
      return Response.json(
        {
          choices: [
            {
              message: { role: "assistant", content: "ответ" },
              index: 0,
              finish_reason: "stop",
            },
          ],
        },
        { headers: { "content-type": "application/json" } },
      );
    }
    if (handlers.other) return await handlers.other(call);
    return Response.json({ data: [] });
  };
  return { fetchFn, calls };
}

// Ключ для тестов собирается в рантайме: литерала «ключа» в исходнике нет.
const TEST_BASIC_KEY = Buffer.from("cid:csecret").toString("base64");
const CONFIG = gigachatConfig({
  GIGACHAT_API_KEY: TEST_BASIC_KEY,
  GIGACHAT_BASE_URL: "https://api.giga.chat/v1",
});

function chatInit(body: Record<string, unknown>): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

const CHAT_URL = "https://api.giga.chat/v1/chat/completions";

describe("gigachatFetch", () => {
  test("Bearer access-токена вместо ключа; тело переводится", async () => {
    invalidateGigachatToken();
    const { fetchFn, calls } = mockFetch();
    const doFetch = gigachatFetch(CONFIG, fetchFn);
    const res = await doFetch(
      CHAT_URL,
      chatInit({
        model: "GigaChat-2-Pro",
        messages: [{ role: "user", content: "привет" }],
        tools: [
          {
            type: "function",
            function: { name: "t", description: "", parameters: {} },
          },
        ],
      }),
    );
    assert.equal(res.status, 200);
    // calls[0] — OAuth, calls[1] — чат.
    const sent = JSON.parse(String(calls[1].init?.body));
    // Санитайзер схемы добавляет обязательный для GigaChat type.
    assert.deepEqual(sent.functions, [
      { name: "t", description: "", parameters: { type: "string" } },
    ]);
    assert.equal(sent.tools, undefined);
    const auth = new Headers(calls[1].init?.headers).get("Authorization");
    assert.match(String(auth), /^Bearer tok-1$/);
    assert.ok(new Headers(calls[1].init?.headers).has("X-Request-ID"));
    const oauthAuth = new Headers(calls[0].init?.headers).get("Authorization");
    assert.match(String(oauthAuth), /^Basic /);
  });

  test("401 обновляет токен и повторяет ровно один раз", async () => {
    invalidateGigachatToken();
    let oauthCalls = 0;
    let chatCalls = 0;
    const { fetchFn, calls } = mockFetch({
      oauth: () => {
        oauthCalls++;
        return Response.json({ access_token: `tok-${oauthCalls}` });
      },
      chat: () => {
        chatCalls++;
        return chatCalls === 1
          ? new Response("expired", { status: 401 })
          : Response.json({
              choices: [
                {
                  message: { role: "assistant", content: "после 401" },
                  index: 0,
                  finish_reason: "stop",
                },
              ],
            });
      },
    });
    const doFetch = gigachatFetch(CONFIG, fetchFn);
    const res = await doFetch(CHAT_URL, chatInit({ model: "m", messages: [] }));
    assert.equal(res.status, 200);
    assert.equal(oauthCalls, 2);
    assert.equal(chatCalls, 2);
    // Порядок: oauth#1, chat#1 (401), oauth#2, chat#2 — ретрай едет с новым токеном.
    const auth = new Headers(calls[3].init?.headers).get("Authorization");
    assert.equal(auth, "Bearer tok-2");
  });

  test("429 повторяет один раз", async () => {
    invalidateGigachatToken();
    let chatCalls = 0;
    const { fetchFn } = mockFetch({
      chat: () => {
        chatCalls++;
        return chatCalls === 1
          ? new Response("busy", { status: 429 })
          : Response.json({
              choices: [
                {
                  message: { role: "assistant", content: "после 429" },
                  index: 0,
                  finish_reason: "stop",
                },
              ],
            });
      },
    });
    const doFetch = gigachatFetch(CONFIG, fetchFn);
    const res = await doFetch(CHAT_URL, chatInit({ model: "m", messages: [] }));
    assert.equal(res.status, 200);
    assert.equal(chatCalls, 2);
  });

  test("SSE: function_call → tool_calls, [DONE] сохраняется", async () => {
    invalidateGigachatToken();
    const sse = [
      'data: {"choices":[{"delta":{"role":"assistant","content":""},"index":0}]}',
      "",
      'data: {"choices":[{"delta":{"content":"","function_call":{"name":"remind","arguments":{"text":"чай"}},"functions_state_id":"s1"},"index":0,"finish_reason":"function_call"}]}',
      "",
      "data: [DONE]",
      "",
    ].join("\n");
    const { fetchFn } = mockFetch({
      chat: () =>
        new Response(sse, { headers: { "content-type": "text/event-stream" } }),
    });
    const doFetch = gigachatFetch(CONFIG, fetchFn);
    const res = await doFetch(
      CHAT_URL,
      chatInit({ model: "m", messages: [], stream: true }),
    );
    const text = await res.text();
    const lines = text.split("\n").filter((l) => l.startsWith("data:"));
    const call = JSON.parse(lines[1].slice(5));
    assert.equal(call.choices[0].finish_reason, "tool_calls");
    assert.equal(call.choices[0].delta.tool_calls[0].function.name, "remind");
    assert.equal(lines[2], "data: [DONE]");
  });

  test("не-chat путь (/models) не переводится", async () => {
    invalidateGigachatToken();
    const { fetchFn, calls } = mockFetch();
    const doFetch = gigachatFetch(CONFIG, fetchFn);
    await doFetch("https://api.giga.chat/v1/models");
    assert.equal(calls.length, 2); // oauth + models
    assert.ok(!calls[1].url.includes("/chat/completions"));
  });

  test("http-адрес отказывается сразу", async () => {
    const { fetchFn } = mockFetch();
    const doFetch = gigachatFetch(CONFIG, fetchFn);
    await assert.rejects(
      () => doFetch("http://api.giga.chat/v1/chat/completions", chatInit({})),
      /https/,
    );
  });

  test("очередь: второй chat-запрос ждёт завершения первого", async () => {
    invalidateGigachatToken();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let chatCalls = 0;
    const { fetchFn } = mockFetch({
      chat: async () => {
        chatCalls++;
        await gate;
        return Response.json({
          choices: [
            {
              message: { role: "assistant", content: `ответ ${chatCalls}` },
              index: 0,
              finish_reason: "stop",
            },
          ],
        });
      },
    });
    const doFetch = gigachatFetch(CONFIG, fetchFn);
    let firstDone = false;
    const first = doFetch(CHAT_URL, chatInit({ model: "m", messages: [] })).then(
      () => {
        firstDone = true;
      },
    );
    const secondState = { done: false };
    const second = doFetch(CHAT_URL, chatInit({ model: "m", messages: [] })).then(
      () => {
        secondState.done = true;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Второй ещё стоит в очереди, пока первый не закрыт.
    assert.equal(firstDone, false);
    assert.equal(secondState.done, false);
    release();
    await Promise.all([first, second]);
    assert.equal(chatCalls, 2);
  });
});
