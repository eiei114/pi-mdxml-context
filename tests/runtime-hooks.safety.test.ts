import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadExtensionHarness, type HandlerMap } from "./helpers/extension-harness.ts";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type {
  BeforeAgentStartEvent,
  BeforeAgentStartEventResult,
  ContextEvent,
  ExtensionCommandContext,
  ExtensionContext,
  ToolResultEvent,
} from "@earendil-works/pi-coding-agent";

const __dirname = dirname(fileURLToPath(import.meta.url));
const markdownFixture = readFileSync(join(__dirname, "fixtures", "wikilink.md"), "utf8");

function createMockContext(hasUI = false): ExtensionContext {
  return {
    hasUI,
    cwd: process.cwd(),
    ui: {
      notify() {},
      setStatus() {},
      editor: async () => undefined,
    },
  } as unknown as ExtensionContext;
}

function createMockCommandContext(hasUI = false): ExtensionCommandContext {
  return createMockContext(hasUI) as ExtensionCommandContext;
}

function readToolResultEvent(text: string, path = "docs/example.md"): ToolResultEvent {
  return {
    type: "tool_result",
    toolCallId: "call-read",
    toolName: "read",
    input: { path },
    content: [{ type: "text", text }],
    isError: false,
    details: undefined,
  } as ToolResultEvent;
}

describe("runtime hook safety", () => {
  it("captures every registered extension hook and command", () => {
    const { handlers, commands } = loadExtensionHarness();
    assert.deepEqual(Object.keys(handlers).sort(), [
      "before_agent_start",
      "context",
      "session_start",
      "tool_result",
    ]);
    assert.deepEqual([...commands.keys()], [
      "mdxml:on",
      "mdxml:off",
      "mdxml:status",
      "mdxml:preview",
    ]);
  });

  it("mdxml:off stops both send-time hooks and mdxml:on restores conversion", async () => {
    // The toggle is module-scoped; use a fresh instance without changing the other cases' state.
    const moduleUrl = new URL(`../index.ts?toggle-test=${randomUUID()}`, import.meta.url);
    const { default: registerExtension } = await import(moduleUrl.href) as typeof import("../index.ts");
    const { handlers, commands } = loadExtensionHarness(registerExtension);
    const { before_agent_start, context, tool_result } = handlers;
    const off = commands.get("mdxml:off");
    const on = commands.get("mdxml:on");
    assert.ok(before_agent_start && context && tool_result && off && on);

    const ctx = createMockCommandContext();
    const runSendHooks = async (phase: "enabled" | "disabled" | "reenabled") => {
      const path = `docs/${phase}.md`;
      const markdown = `**${phase} context**\n\n${markdownFixture}`;
      const readEvent = {
        ...readToolResultEvent(`**${phase} tool result**\n\n${markdownFixture}`, path),
        toolCallId: `call-${phase}`,
      };
      const message: ToolResultMessage = {
        role: "toolResult",
        toolName: readEvent.toolName,
        toolCallId: readEvent.toolCallId,
        content: readEvent.content,
        isError: false,
        timestamp: 1,
      };
      const promptEvent = {
        type: "before_agent_start",
        prompt: "hi",
        systemPrompt: markdown,
        systemPromptOptions: { cwd: process.cwd(), contextFiles: [{ path, content: markdown }] },
      } as BeforeAgentStartEvent;
      const promptResult = await before_agent_start(promptEvent, ctx);
      await tool_result(readEvent);
      const contextResult = await context({ type: "context", messages: [message] }, ctx);

      if (phase === "disabled") {
        assert.equal(promptResult, undefined, "before_agent_start must not replace the prompt while disabled");
        assert.equal(contextResult, undefined, "context must not replace messages while disabled");
      } else {
        assert.match(promptResult?.systemPrompt ?? "", /<markdown_context source="context_file"/, `${phase}: expected converted system prompt`);
        assert.ok(promptResult?.systemPrompt?.includes(`<strong>${phase} context</strong>`));
        const sent = contextResult?.messages?.[0];
        assert.equal(sent?.role, "toolResult");
        const block = sent.content[0];
        assert.equal(block?.type, "text");
        assert.match(block.text, /<markdown_context source="tool_result"/);
        assert.ok(block.text.includes(`<strong>${phase} tool result</strong>`));
      }
    };

    await runSendHooks("enabled");
    await off.handler("", ctx);
    await runSendHooks("disabled");
    await on.handler("", ctx);
    await runSendHooks("reenabled");
  });

  it("before_agent_start survives missing systemPromptOptions", async () => {
    const { handlers } = loadExtensionHarness();
    const event = {
      type: "before_agent_start",
      prompt: "hi",
      systemPrompt: markdownFixture,
      systemPromptOptions: undefined,
    } as unknown as BeforeAgentStartEvent;

    const result = await handlers.before_agent_start?.(event, createMockContext());
    assert.deepEqual(result, { systemPrompt: markdownFixture });
  });

  it("before_agent_start survives missing contextFiles", async () => {
    const { handlers } = loadExtensionHarness();
    const event = {
      type: "before_agent_start",
      prompt: "hi",
      systemPrompt: markdownFixture,
      systemPromptOptions: { cwd: process.cwd() },
    } as BeforeAgentStartEvent;

    const result = await handlers.before_agent_start?.(event, createMockContext());
    assert.deepEqual(result, { systemPrompt: markdownFixture });
  });

  it("before_agent_start converts markdown context files when present", async () => {
    const { handlers } = loadExtensionHarness();
    const event = {
      type: "before_agent_start",
      prompt: "hi",
      systemPrompt: markdownFixture,
      systemPromptOptions: {
        cwd: process.cwd(),
        contextFiles: [{ path: "docs/example.md", content: markdownFixture }],
      },
    } as unknown as BeforeAgentStartEvent;

    const result = await handlers.before_agent_start?.(event, createMockContext());
    assert.ok(result?.systemPrompt);
    assert.notEqual(result?.systemPrompt, markdownFixture);
    assert.match(result?.systemPrompt ?? "", /<markdown_context/);
  });

  it("before_agent_start skips unembedded Markdown without changing the system prompt", async () => {
    // Isolate the extension's module-scoped diagnostics from other hook tests.
    const moduleUrl = new URL(`../index.ts?unembedded-test=${randomUUID()}`, import.meta.url);
    const { default: registerExtension } = await import(moduleUrl.href) as typeof import("../index.ts");
    const { before_agent_start, context } = loadExtensionHarness(registerExtension).handlers;
    assert.ok(before_agent_start && context);

    const markdown = "## Trail notes\n\n**Route:** Follow the gravel path to the footbridge. "
      + "After crossing the creek, take the longer loop through the meadow and return to the trailhead. "
      + "The meadow path can be muddy after rain, so wear boots and leave extra time for the walk. "
      + "At the fork by the old oak, stay on the marked path until the trailhead comes back into view.\n";
    const systemPrompt = "System instructions\r\n\r\nKeep Café intact.  \r\n";
    const event = {
      type: "before_agent_start",
      prompt: "hi",
      systemPrompt,
      systemPromptOptions: {
        cwd: process.cwd(),
        contextFiles: [{ path: "docs/trail-notes.md", content: markdown }],
      },
    } as BeforeAgentStartEvent;

    const ctx = createMockContext(true);
    let status: string | undefined;
    ctx.ui.setStatus = (key, value) => {
      if (key === "mdxml") status = value;
    };

    assert.deepEqual(await before_agent_start(event, ctx), { systemPrompt });
    // The send-time context hook commits the active counters for diagnostics.
    await context({ type: "context", messages: [] }, ctx);
    assert.equal(status, "mdxml:on 0c/1s");

    // With the same file embedded, it must convert rather than hit the Expansion Guard.
    const embedded = await before_agent_start({ ...event, systemPrompt: systemPrompt + markdown }, ctx);
    assert.match(embedded?.systemPrompt ?? "", /<strong>Route:<\/strong>/);
    await context({ type: "context", messages: [] }, ctx);
    assert.equal(status, "mdxml:on 1c/0s");
  });

  it("before_agent_start replaces every repeated context file occurrence", async () => {
    const { handlers } = loadExtensionHarness();
    const event = {
      type: "before_agent_start",
      prompt: "hi",
      systemPrompt: `${markdownFixture}\n${markdownFixture}`,
      systemPromptOptions: {
        cwd: process.cwd(),
        contextFiles: [{ path: "docs/example.md", content: markdownFixture }],
      },
    } as unknown as BeforeAgentStartEvent;

    const result = await handlers.before_agent_start?.(event, createMockContext());
    const convertedCount = (result?.systemPrompt?.match(/<markdown_context/g) ?? []).length;
    assert.equal(convertedCount, 2);
  });

  it("before_agent_start preserves literal $& and $$ in context replacement", async () => {
    const { handlers } = loadExtensionHarness();
    // Keep the note long enough that the XML wrapper stays within the expansion guard.
    const body = "This note documents shell and template syntax. When quoting an example, copy the symbols exactly as written so the reader can distinguish the original notation from the text produced by a replacement operation: ";
    const markdown = `${body}\`$&\` and \`$$\`.\n`;
    const prefix = "System instructions\n\n";
    const suffix = "\n\nEnd of context";
    const path = "docs/literal-dollars.md";
    const event = {
      type: "before_agent_start",
      prompt: "hi",
      systemPrompt: `${prefix}${markdown}${suffix}`,
      systemPromptOptions: { cwd: process.cwd(), contextFiles: [{ path, content: markdown }] },
    } as BeforeAgentStartEvent;
    const original = structuredClone(event);

    const result = await handlers.before_agent_start?.(event, createMockContext());
    const expectedXml = [
      `<markdown_context source="context_file" path="${path}" original_format="markdown" converted_by="pi-mdxml-context">`,
      `<paragraph>${body}<code>$&amp;</code> and <code>$$</code>.</paragraph>`,
      "</markdown_context>",
    ].join("\n");
    assert.equal(result?.systemPrompt, `${prefix}${expectedXml}${suffix}`);
    assert.deepEqual(event, original);
  });

  it("tool_result ignores image-only content without throwing", async () => {
    const { handlers } = loadExtensionHarness();
    const event = {
      type: "tool_result",
      toolCallId: "call-1",
      toolName: "read",
      input: { path: "docs/example.md" },
      content: [{ type: "image", data: "abc", mimeType: "image/png" }],
      isError: false,
      details: undefined,
    } as ToolResultEvent;

    const toolResult = handlers.tool_result;
    assert.ok(toolResult);
    await assert.doesNotReject(async () => toolResult(event));
  });

  it("context leaves image-only tool results unchanged", async () => {
    const { handlers } = loadExtensionHarness();
    const imageOnly: ToolResultMessage = {
      role: "toolResult",
      toolCallId: "call-2",
      toolName: "read",
      content: [{ type: "image", data: "abc", mimeType: "image/png" }],
      isError: false,
      timestamp: 1,
    };
    const event: ContextEvent = {
      type: "context",
      messages: [imageOnly],
    };

    const result = await handlers.context?.(event, createMockContext());
    assert.equal(result?.messages?.[0], imageOnly);
  });

  it("context converts Markdown around a tool result image without changing the original", async () => {
    const { handlers } = loadExtensionHarness();
    const image = { type: "image" as const, data: "c3ludGhldGlj", mimeType: "image/png" };
    const toolMessage: ToolResultMessage = {
      role: "toolResult",
      toolCallId: "call-read",
      toolName: "read",
      content: [
        // Use full paragraphs so XML wrapper overhead does not trip the expansion guard.
        { type: "text", text: "**Before the image** is a short introduction to a fictional field guide describing how to recognize the trees along a woodland trail.\n" },
        image,
        { type: "text", text: "*After the image* is a note suggesting that readers compare the illustrated leaves with the leaves they find beside the trail." },
      ],
      isError: false,
      timestamp: 2,
    };
    const original = structuredClone(toolMessage);
    const event: ContextEvent = { type: "context", messages: [toolMessage] };

    await handlers.tool_result?.({ ...readToolResultEvent(""), content: toolMessage.content });
    const result = await handlers.context?.(event, createMockContext());

    const sent = result?.messages?.[0];
    assert.equal(sent?.role, "toolResult");
    assert.equal(sent.content.length, 3);
    const [converted, sentImage, trailing] = sent.content;
    assert.equal(converted?.type, "text");
    assert.match(converted.text, /<markdown_context\b/);
    assert.match(converted.text, /<strong>Before the image<\/strong>[\s\S]*<emphasis>After the image<\/emphasis>/);
    assert.deepEqual(sentImage, original.content[1]);
    assert.deepEqual(trailing, { type: "text", text: "" });
    assert.deepEqual(toolMessage, original);
  });

  it("context converts .md-path tool results that bypass the content heuristic", async () => {
    const { handlers } = loadExtensionHarness();
    const text = `# Plain heading\n${"Ordinary note body. ".repeat(30)}`;
    await handlers.tool_result?.(readToolResultEvent(text));

    const toolMessage: ToolResultMessage = {
      role: "toolResult",
      toolCallId: "call-read",
      toolName: "read",
      content: [{ type: "text", text }],
      isError: false,
      timestamp: 2,
    };
    const result = await handlers.context?.(
      { type: "context", messages: [toolMessage] },
      createMockContext(),
    );

    const converted = result?.messages?.[0] as ToolResultMessage;
    assert.match(converted.content[0]?.type === "text" ? converted.content[0].text : "", /<markdown_context/);
  });

  it("context converts tracked markdown tool results for provider-bound messages", async () => {
    const { handlers } = loadExtensionHarness();
    await handlers.tool_result?.(readToolResultEvent(markdownFixture, "src/example.txt"));

    const toolMessage: ToolResultMessage = {
      role: "toolResult",
      toolCallId: "call-read",
      toolName: "read",
      content: [{ type: "text", text: markdownFixture }],
      isError: false,
      timestamp: 2,
    };
    const result = await handlers.context?.(
      { type: "context", messages: [toolMessage] },
      createMockContext(),
    );
    const converted = result?.messages?.[0] as ToolResultMessage;
    assert.equal(converted.role, "toolResult");
    assert.match(converted.content[0]?.type === "text" ? converted.content[0].text : "", /<markdown_context/);
  });

  it("context preserves a guarded provider-bound tool result and reports the expansion-ratio skip", async () => {
    // Fresh module instance keeps module-scoped guard events and counters away from other cases.
    const moduleUrl = new URL(`../index.ts?guard-fallback-test=${randomUUID()}`, import.meta.url);
    const { default: registerExtension } = await import(moduleUrl.href) as typeof import("../index.ts");
    const { handlers, commands } = loadExtensionHarness(registerExtension);
    const toolResultHook = handlers.tool_result;
    const contextHook = handlers.context;
    const statusCommand = commands.get("mdxml:status");
    assert.ok(toolResultHook && contextHook && statusCommand);

    const markdown = "# Hi";
    const path = "docs/short.md";
    const toolCallId = "call-guard-fallback";
    const readEvent = { ...readToolResultEvent(markdown, path), toolCallId };
    const toolMessage: ToolResultMessage = {
      role: "toolResult",
      toolName: readEvent.toolName,
      toolCallId,
      content: readEvent.content,
      isError: false,
      timestamp: 2,
    };
    const original = structuredClone(toolMessage);

    const statuses: Array<string | undefined> = [];
    const notices: Array<{ message: string; type?: string }> = [];
    const ctx = createMockContext(true);
    ctx.ui.setStatus = (key, value) => {
      if (key === "mdxml") statuses.push(value);
    };
    ctx.ui.notify = (message, type) => {
      notices.push({ message, type });
    };

    const readText = (message: unknown): string => {
      const part = (message as ToolResultMessage).content[0];
      return part?.type === "text" ? part.text : "";
    };

    await toolResultHook(readEvent);
    const result = await contextHook({ type: "context", messages: [toolMessage] }, ctx);

    // A guarded result reaches the provider as the untouched original message.
    const sent = result?.messages?.[0];
    assert.equal(sent, toolMessage, "context must return the original message object when the guard skips");
    assert.deepEqual(sent, original, "context must not mutate the provider-bound tool result");
    assert.equal(readText(sent), markdown, "the original Markdown text must be retained verbatim");
    assert.doesNotMatch(readText(sent), /<markdown_context/, "a skipped result must not be sent as XML");

    // The status line counts the skip, and /mdxml:status names the guard category and sizes.
    assert.deepEqual(statuses, ["mdxml:on 0c/1s"]);
    const commandCtx = createMockCommandContext(true);
    commandCtx.ui.notify = (message, type) => {
      notices.push({ message, type });
    };
    await statusCommand.handler("", commandCtx);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.type, "info");
    const statusMessage = notices[0]?.message ?? "";
    assert.match(
      statusMessage,
      /^mdxml:on; last converted=0; skipped=1; recent=1; guard: expansion_ratio 4→\d+ \(\d+\.\dx\) docs\/short\.md$/,
    );
    const guardEntry = statusMessage.match(/guard: (.*)$/)?.[1] ?? "";
    const entry = /^(\w+) (\d+)→(\d+) \((\d+\.\d)x\) (.+)$/.exec(guardEntry);
    assert.ok(entry, `expected one sized guard entry, got: ${guardEntry}`);
    const [category, originalChars, outputChars, ratio, label] = entry.slice(1);
    assert.equal(category, "expansion_ratio");
    assert.equal(Number(originalChars), markdown.length);
    const emittedChars = Number(outputChars);
    assert.ok(Number.isSafeInteger(emittedChars) && emittedChars > 2 * markdown.length);
    assert.equal(Number(ratio), Number((emittedChars / markdown.length).toFixed(1)));
    assert.equal(label, path);

    // Anti-vacuity: the same path converts once the content clears the guard, so the skip above
    // comes from the Expansion Guard rather than a hook that never ran.
    const longText = `# Long heading\n\n${"Guarded conversion body sentence. ".repeat(8)}`;
    const longCallId = "call-guard-cleared";
    const longEvent = { ...readToolResultEvent(longText, path), toolCallId: longCallId };
    const longMessage: ToolResultMessage = {
      role: "toolResult",
      toolName: longEvent.toolName,
      toolCallId: longCallId,
      content: longEvent.content,
      isError: false,
      timestamp: 3,
    };
    await toolResultHook(longEvent);
    const convertedResult = await contextHook({ type: "context", messages: [longMessage] }, ctx);
    const convertedText = readText(convertedResult?.messages?.[0]);
    assert.match(convertedText, /<markdown_context source="tool_result" path="docs\/short\.md"/);
    assert.match(convertedText, /<section depth="1" title="Long heading">/);
    assert.equal(statuses.at(-1), "mdxml:on 1c/1s");
  });

  const nonMarkdownResults = [
    {
      name: "JSON",
      toolName: "read",
      input: { path: "package.json" },
      text: '{\n  "name": "example",\n  "enabled": true\n}\n',
    },
    {
      name: "unified diff",
      toolName: "bash",
      input: { command: "git diff -- src/index.ts" },
      text: "diff --git a/src/index.ts b/src/index.ts\nindex 1234567..89abcde 100644\n--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1 +1 @@\n-const oldValue = 1;\n+const newValue = 2;\n",
    },
    {
      name: "terminal output",
      toolName: "bash",
      input: { command: "npm test" },
      text: "> example@1.0.0 test\n> node --test\n\nTests passed: 12\n",
    },
  ];

  for (const [index, fixture] of nonMarkdownResults.entries()) {
    it(`leaves ${fixture.name} tool results unchanged at send time`, async () => {
      const { handlers } = loadExtensionHarness();
      const toolCallId = `call-non-markdown-${index}`;
      const originalContent = [{ type: "text" as const, text: fixture.text }];

      await handlers.tool_result?.({
        type: "tool_result",
        toolCallId,
        toolName: fixture.toolName,
        input: fixture.input,
        content: originalContent,
        isError: false,
        details: undefined,
      } as ToolResultEvent);

      const toolMessage: ToolResultMessage = {
        role: "toolResult",
        toolCallId,
        toolName: fixture.toolName,
        content: originalContent,
        isError: false,
        timestamp: 3,
      };
      const result = await handlers.context?.(
        { type: "context", messages: [toolMessage] },
        createMockContext(),
      );
      const sentMessage = result?.messages?.[0] as ToolResultMessage;

      assert.deepEqual(sentMessage.content, originalContent);
      assert.equal(sentMessage.content[0]?.type === "text" ? sentMessage.content[0].text : "", fixture.text);
    });
  }

  it("preview command does not touch UI when hasUI is false", async () => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    let editorCalls = 0;
    const ctx = createMockCommandContext(false);
    ctx.ui.editor = async () => {
      editorCalls += 1;
      return undefined;
    };

    await preview.handler("missing.md", ctx);
    assert.equal(editorCalls, 0);
  });

  it("preview command reports read errors when UI exists", async () => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const notifications: Array<{ message: string; type?: string }> = [];
    const ctx = createMockCommandContext(true);
    ctx.ui.notify = (message, type) => {
      notifications.push({ message, type });
    };
    ctx.ui.editor = async () => undefined;

    const missingPath = `__missing-${randomUUID()}.md`;
    await preview.handler(missingPath, ctx);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0]?.type, "error");
    assert.match(notifications[0]?.message ?? "", /Failed to read/);
  });

  it("preview command reports editor failures when UI exists", async () => {
    const { handlers, commands } = loadExtensionHarness();
    await handlers.tool_result?.(readToolResultEvent(markdownFixture));

    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const notifications: Array<{ message: string; type?: string }> = [];
    const ctx = createMockCommandContext(true);
    ctx.ui.notify = (message, type) => {
      notifications.push({ message, type });
    };
    ctx.ui.editor = async () => {
      throw new Error("editor unavailable");
    };

    await preview.handler("recent:1", ctx);
    assert.ok(notifications.some((entry) => entry.type === "error" && /editor failed/i.test(entry.message)));
  });

  it("preview command shows the usage warning for an empty argument", async () => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const notifications: Array<{ message: string; type?: string }> = [];
    let editorCalls = 0;
    const ctx = createMockCommandContext(true);
    ctx.ui.notify = (message, type) => {
      notifications.push({ message, type });
    };
    ctx.ui.editor = async () => {
      editorCalls += 1;
      return undefined;
    };

    await assert.doesNotReject(async () => preview.handler("", ctx));
    assert.deepEqual(notifications, [
      { message: "Usage: /mdxml:preview <path.md|recent:N>", type: "warning" },
    ]);
    assert.equal(editorCalls, 0);
  });

  it("preview command reports missing recent items for out-of-range recent:N", async () => {
    // Fresh module instance so the recent store starts empty and stays isolated from other cases.
    const moduleUrl = new URL(`../index.ts?preview-arg-test=${randomUUID()}`, import.meta.url);
    const { default: registerExtension } = await import(moduleUrl.href) as typeof import("../index.ts");
    const { handlers, commands } = loadExtensionHarness(registerExtension);
    const toolResultHook = handlers.tool_result;
    const preview = commands.get("mdxml:preview");
    assert.ok(toolResultHook && preview);

    const runPreview = async (target: string) => {
      const notifications: Array<{ message: string; type?: string }> = [];
      let editorCalls = 0;
      const ctx = createMockCommandContext(true);
      ctx.ui.notify = (message, type) => {
        notifications.push({ message, type });
      };
      ctx.ui.editor = async () => {
        editorCalls += 1;
        return undefined;
      };

      await assert.doesNotReject(async () => preview.handler(target, ctx));
      assert.deepEqual(notifications, [
        { message: `No recent Markdown item: ${target}`, type: "error" },
      ]);
      assert.equal(editorCalls, 0);
    };

    // Out of range while the recent store is empty.
    await runPreview("recent:9");
    // With one stored item, recent:0 stays invalid (1-based) and recent:2 is past the end.
    await toolResultHook(readToolResultEvent(markdownFixture));
    await runPreview("recent:0");
    await runPreview("recent:2");
  });
});

describe("roadmap snapshot accuracy", () => {
  const repoRoot = join(__dirname, "..");
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    version: string;
    files?: string[];
  };
  const roadmap = readFileSync(join(repoRoot, "ROADMAP.md"), "utf8");
  const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
  const compareVersions = (left: string, right: string) => {
    const a = left.split(".").map(Number);
    const b = right.split(".").map(Number);
    for (let index = 0; index < 3; index += 1) {
      if (a[index] !== b[index]) return a[index] - b[index];
    }
    return 0;
  };

  it("matches package.json version in the current state snapshot table", () => {
    const match = roadmap.match(/\|\s*Version \(`package\.json`\)\s*\|\s*`([^`]+)`\s*\|/);
    assert.ok(match, "ROADMAP snapshot must include a package.json version row");
    assert.equal(match[1], pkg.version);
  });

  it("documents npm latest at or below the staged package version", () => {
    const match = roadmap.match(/\|\s*Latest published on npm\s*\|\s*`([^`]+)`/);
    assert.ok(match, "ROADMAP snapshot must include a latest npm version row");
    assert.ok(
      compareVersions(match[1], pkg.version) <= 0,
      "Latest published npm version must not be ahead of package.json",
    );
  });

  it("documents npm publish gap closure through the latest published version in Phase 3", () => {
    const phase3 = roadmap.match(/(?:^|\n)### Phase 3[\s\S]*?(?=\n### |$)/)?.[0];
    assert.ok(phase3, "ROADMAP must include Phase 3");
    const match = phase3.match(/0\.1\.3–(0\.1\.\d+) are on npm/);
    assert.ok(match, "ROADMAP Phase 3 must document the resolved npm publish gap range");
    const latest = roadmap.match(/\|\s*Latest published on npm\s*\|\s*`([^`]+)`/);
    assert.ok(latest, "ROADMAP snapshot must include a latest npm version row");
    assert.equal(match[1], latest[1], "Phase 3 npm range must end at the latest published version");
  });

  it("does not keep stale npm publish-gap investigation text in seed 07", () => {
    assert.doesNotMatch(
      roadmap,
      /npm registry latest\s+is 0\.1\.2 while package\.json is 0\.1\.5/,
      "seed 07 must not reference the resolved 0.1.2/0.1.5 npm publish-gap investigation",
    );
    const seed07 = roadmap.match(/### 07[\s\S]*?```markdown[\s\S]*?```/);
    assert.ok(seed07, "ROADMAP must include seed 07 block");
    assert.match(
      seed07[0],
      /npm publish-gap investigation is \*\*resolved\*\*/i,
      "seed 07 must document the resolved npm publish gap",
    );
    const templateChecklist = roadmap.match(/(?:^|\n)## Template-compliance checklist[\s\S]*?(?=\n## |$)/)?.[0];
    assert.ok(templateChecklist, "ROADMAP must include a Template-compliance checklist section");
    const releaseRow = templateChecklist.match(
      /- \[[ x]\] Release pipeline publishes every validated version[^\n]*/,
    );
    assert.ok(releaseRow, "ROADMAP checklist must include a release pipeline row");
    const latest = roadmap.match(/\|\s*Latest published on npm\s*\|\s*`([^`]+)`/)?.[1];
    assert.ok(latest, "ROADMAP snapshot must include a latest npm version row");
    if (latest === pkg.version) {
      assert.match(releaseRow[0], /^- \[x\]/, "release pipeline checklist row must be checked when npm matches package.json");
    } else {
      assert.match(releaseRow[0], /^- \[ \]/, "release pipeline checklist row must remain open before publication");
      assert.match(releaseRow[0], /pending|human-owned/i, "release pipeline row must explain the unpublished staged version");
    }
    assert.ok(
      releaseRow[0].includes(latest),
      "release pipeline checklist row must document the latest published version",
    );
  });

  it("marks SECURITY.md present when the file exists", () => {
    const securityPath = join(repoRoot, "SECURITY.md");
    assert.ok(existsSync(securityPath), "SECURITY.md must exist for this assertion");
    const row = roadmap.match(/- \[[ x]\] `SECURITY\.md` present[^\n]*/);
    assert.ok(row, "ROADMAP checklist must include a SECURITY.md row");
    assert.match(row[0], /^- \[x\]/, "SECURITY.md checklist row must be checked when the file exists");
    assert.match(row[0], /shipped in `package\.json` `files`/, "SECURITY.md row must document package publication");
    assert.match(row[0], /linked from README/, "SECURITY.md row must document the README link");
    assert.doesNotMatch(row[0], /missing today/i, "SECURITY.md row must not claim the file is missing");
    assert.ok(
      Array.isArray(pkg.files) && pkg.files.includes("SECURITY.md"),
      "package.json files must include SECURITY.md",
    );
    assert.match(
      readme,
      /\[[^\]]*\]\(SECURITY\.md\)/,
      "README must include a markdown link targeting SECURITY.md",
    );
  });
});

describe("developer tooling accuracy", () => {
  const repoRoot = join(__dirname, "..");
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as {
    version: string;
    scripts?: { test?: string };
  };
  const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
  const roadmap = readFileSync(join(repoRoot, "ROADMAP.md"), "utf8");
  const usage = readFileSync(join(repoRoot, "docs", "usage.md"), "utf8");
  const contributing = readFileSync(join(repoRoot, "CONTRIBUTING.md"), "utf8");
  const testScript = pkg.scripts?.test ?? "";
  const testFiles = readdirSync(join(repoRoot, "tests"))
    .filter((name) => name.endsWith(".test.ts"))
    .sort();

  it("documents the latest published npm version in README pin example", () => {
    const latest = roadmap.match(/\|\s*Latest published on npm\s*\|\s*`([^`]+)`/)?.[1];
    assert.ok(latest, "ROADMAP snapshot must include a latest npm version row");
    assert.match(
      readme,
      new RegExp(`pi install npm:pi-mdxml-context@${latest.replace(/\./g, "\\.")}\\b`),
      "README pin example must match ROADMAP latest published npm version",
    );
  });

  it("documents working local test commands in docs/usage.md", () => {
    assert.match(usage, /node scripts\/run-tests\.mjs/);
    assert.match(usage, /tests\/\*\.test\.ts/);
    assert.doesNotMatch(
      usage,
      /--test --watch tests\/[`'"]?\s*$/m,
      "docs/usage.md must not recommend bare tests/ as a node --test target",
    );
  });

  it("documents working watch-mode commands in CONTRIBUTING.md", () => {
    assert.match(contributing, /node scripts\/run-tests\.mjs --watch/);
    assert.doesNotMatch(
      contributing,
      /Use\s+node\s+(?:--experimental-strip-types\s+)?--test(?:\s+--watch)?\s+tests\//,
      "CONTRIBUTING.md must not recommend tests/ as a node --test target",
    );
    assert.doesNotMatch(
      contributing,
      /--test --watch tests\/[`'"]?\s*$/m,
      "CONTRIBUTING.md must not recommend bare tests/ as a node --test target",
    );
  });

  it("runs every tests/*.test.ts via scripts/run-tests.mjs", () => {
    if (process.env.PI_MDXML_RUNNER_CHILD === "1") return;
    execFileSync(process.execPath, ["scripts/run-tests.mjs"], {
      cwd: repoRoot,
      stdio: "pipe",
      env: { ...process.env, PI_MDXML_RUNNER_CHILD: "1" },
    });
  });

  it("delegates npm test to scripts/run-tests.mjs", () => {
    assert.match(testScript, /scripts\/run-tests\.mjs/);
  });

  it("provides scripts/run-tests.mjs for glob-based local runs", () => {
    const runner = join(repoRoot, "scripts", "run-tests.mjs");
    assert.ok(existsSync(runner), "scripts/run-tests.mjs must exist for glob-based local test runs");
    const content = readFileSync(runner, "utf8");
    assert.match(content, /\.endsWith\("\.test\.ts"\)/);
    assert.match(content, /--experimental-strip-types/);
  });
});

describe("workflow action versions", () => {
  const workflowsDir = join(__dirname, "..", ".github", "workflows");

  for (const file of readdirSync(workflowsDir)) {
    if (!file.endsWith(".yml") && !file.endsWith(".yaml")) continue;
    it(`${file} uses supported checkout and setup-node major versions`, () => {
      const content = readFileSync(join(workflowsDir, file), "utf8");

      for (const action of ["actions/checkout", "actions/setup-node"]) {
        const reference = `${action}@`;
        if (!content.includes(reference)) continue;

        const versions = [...content.matchAll(new RegExp(`${reference}([^\\s]+)`, "g"))].map(
          ([, version]) => version,
        );
        assert.ok(versions.length > 0, `${action} must use a versioned major tag`);

        for (const version of versions) {
          const match = /^v(\d+)$/.exec(version);
          assert.ok(match, `${action}@${version} must use a versioned major tag`);
          assert.ok(Number(match[1]) >= 6, `${action}@${version} must use v6 or newer`);
        }
      }
    });
  }
});
