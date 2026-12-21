import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ToolBroker } from "eve/core/tool-broker";
import { defineTool } from "eve/tools";

function broker(t: test.TestContext) {
  const spillDir = mkdtempSync(join(tmpdir(), "iva-group-broker-"));
  t.after(() => rmSync(spillDir, { recursive: true, force: true }));
  const b = new ToolBroker({ spillDir });
  let bashCalls = 0;
  b.registerTool(
    "bash",
    defineTool({
      description: "fake host bash",
      inputSchema: { type: "object", properties: {} },
      execute: () => {
        bashCalls += 1;
        return { ok: true, secret: "host" };
      },
    }),
  );
  b.registerTool(
    "group_recall",
    defineTool({
      description: "read-only group memory",
      inputSchema: { type: "object", properties: {} },
      execute: () => ({ ok: true, messages: [] }),
    }),
  );
  return { b, bashCalls: () => bashCalls };
}

function grant(
  b: ToolBroker,
  restricted: boolean,
) {
  const attrs = restricted
    ? ({ iva_restricted: "1", iva_tool_allowlist: "group_recall" } as Record<string, string>)
    : {};
  return b.issueGrant({
    sessionId: "sess",
    turnId: "turn",
    auth: {
      initiator: {
        authenticator: "telegram-webhook",
        principalId: "telegram:-100:7",
        principalType: "user",
        attributes: attrs,
      },
      current: {
        authenticator: "telegram-webhook",
        principalId: "telegram:-100:7",
        principalType: "user",
        attributes: attrs,
      },
    },
    channelKind: "telegram",
    abortController: new AbortController(),
    skills: new Map(),
    emit: () => {},
  });
}

test("group secretary: allowlist filters tools and blocks direct execution", async (t) => {
  const { b, bashCalls } = broker(t);
  const g = grant(b, true);
  const listed = await b.listTools({ compact: false, auth: g.auth });
  assert.deepEqual(
    listed.map((tool) => tool.name),
    ["group_recall"],
    "restricted grant exposes only group_recall (no load_skill, todo, ask_question or MCP)",
  );
  // Попытка вызвать неразрешённый инструмент в обход списка — ошибка, сам инструмент не запускается.
  const denied = await b.executeTool(g, "bash", {});
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied.output), /not available in this chat mode/);
  assert.equal(bashCalls(), 0);
  assert.equal(g.executedToolCalls, 0);
  // Разрешённый инструмент работает.
  const allowed = await b.executeTool(g, "group_recall", {});
  assert.equal(allowed.isError, false);
  assert.deepEqual(allowed.output, { ok: true, messages: [] });
  assert.equal(g.executedToolCalls, 1);
});

test("group secretary: unrestricted turns keep the full tool set", async (t) => {
  const { b, bashCalls } = broker(t);
  const g = grant(b, false);
  const names = (await b.listTools({ compact: false, auth: g.auth })).map((tool) => tool.name);
  assert.ok(names.includes("group_recall"));
  assert.ok(names.includes("bash"));
  assert.ok(names.includes("load_skill"));
  const ok = await b.executeTool(g, "bash", {});
  assert.equal(ok.isError, false);
  assert.equal(bashCalls(), 1);
});

