import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it, mock } from "node:test";
import { fileURLToPath } from "node:url";
import type { ExtensionCommandContext, ToolResultEvent } from "@earendil-works/pi-coding-agent";
import { loadExtensionHarness } from "./helpers/extension-harness.ts";
import { MAX_COMPLETIONS, MAX_RECENT, normalizePreviewArg } from "../index.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const markdownFixture = readFileSync(join(__dirname, "fixtures", "wikilink.md"), "utf8");

function createMockCommandContext(cwd: string): ExtensionCommandContext {
  return {
    hasUI: true,
    cwd,
    ui: {
      notify() {},
      setStatus() {},
      editor: async () => undefined,
    },
  } as unknown as ExtensionCommandContext;
}

function createHeadlessCommandContext(cwd: string): ExtensionCommandContext {
  const forbidUI = () => {
    throw new Error("headless preview must not touch the UI");
  };
  return {
    hasUI: false,
    cwd,
    ui: {
      notify: forbidUI,
      setStatus: forbidUI,
      editor: async () => forbidUI(),
    },
  } as unknown as ExtensionCommandContext;
}

function captureConsole(t: { after: (fn: () => void) => void }): { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  mock.method(console, "log", (...args: unknown[]) => {
    stdout.push(args.map(String).join(" "));
  });
  mock.method(console, "error", (...args: unknown[]) => {
    stderr.push(args.map(String).join(" "));
  });
  t.after(() => mock.restoreAll());
  return { stdout, stderr };
}

function readToolResultEvent(toolCallId: string, text: string, path: string): ToolResultEvent {
  return {
    type: "tool_result",
    toolCallId,
    toolName: "read",
    input: { path },
    content: [{ type: "text", text }],
    isError: false,
    details: undefined,
  } as ToolResultEvent;
}

describe("preview path normalization", () => {
  it("strips @ prefix and normalizes Windows separators", () => {
    assert.equal(normalizePreviewArg("  @docs\\\\note.md  "), "docs/note.md");
    assert.equal(normalizePreviewArg("src\\readme.md"), "src/readme.md");
  });
});

describe("recent store", () => {
  it("keeps recent:1 as the newest item after eviction", async () => {
    const { handlers, commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    for (let index = 0; index < MAX_RECENT + 3; index += 1) {
      await handlers.tool_result?.(
        readToolResultEvent(
          `call-${index}`,
          `${markdownFixture}\n<!-- marker-${index} -->`,
          `docs/item-${index}.md`,
        ),
      );
    }

    let editorContent = "";
    const ctx = createMockCommandContext(process.cwd());
    ctx.ui.editor = async (_title, content) => {
      editorContent = content ?? "";
      return undefined;
    };

    await preview.handler("recent:1", ctx);
    assert.match(editorContent, /marker-22/);
  });

  it("orders recent:1 before recent:2 for newest-first access", async () => {
    const { handlers, commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    await handlers.tool_result?.(
      readToolResultEvent("call-first", `${markdownFixture}\n<!-- first -->`, "docs/first.md"),
    );
    await handlers.tool_result?.(
      readToolResultEvent("call-second", `${markdownFixture}\n<!-- second -->`, "docs/second.md"),
    );

    const seen: string[] = [];
    const ctx = createMockCommandContext(process.cwd());
    ctx.ui.editor = async (_title, content) => {
      seen.push(content ?? "");
      return undefined;
    };

    await preview.handler("recent:1", ctx);
    await preview.handler("recent:2", ctx);
    assert.match(seen[0] ?? "", /second/);
    assert.match(seen[1] ?? "", /first/);
  });
});

describe("preview autocomplete", () => {
  const { handlers, commands } = loadExtensionHarness();
  const complete = commands.get("mdxml:preview")?.getArgumentCompletions;
  assert.ok(complete);
  const startSession = (cwd: string) => {
    assert.ok(handlers.session_start);
    handlers.session_start({ type: "session_start", reason: "startup" }, createMockCommandContext(cwd));
  };
  let workspace: string | undefined;

  before(async () => {
    workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-completions-"));
    const docs = join(workspace, "docs");
    mkdirSync(docs);
    for (let index = 0; index < MAX_COMPLETIONS; index += 1) {
      writeFileSync(join(docs, `sample-${index.toString().padStart(2, "0")}.md`), markdownFixture);
    }
    writeFileSync(join(docs, "sample.txt"), "Not Markdown");
    writeFileSync(join(docs, "mdx-sample.mdx"), markdownFixture);
    writeFileSync(join(docs, "other.md"), markdownFixture);
    const guides = join(docs, "Guides");
    mkdirSync(guides);
    writeFileSync(join(guides, "GettingStarted.md"), markdownFixture);
    const greek = join(workspace, "ΟΣΑ");
    mkdirSync(greek);
    writeFileSync(join(greek, "ΟΣ-note.md"), markdownFixture);
    startSession(workspace);

    for (let index = 0; index < MAX_RECENT; index += 1) {
      await handlers.tool_result?.(
        readToolResultEvent(
          `call-auto-${index}`,
          `${markdownFixture}\n<!-- auto-${index} -->`,
          `docs/auto-${index}.md`,
        ),
      );
    }
  });

  after(() => {
    startSession(process.cwd());
    if (workspace) rmSync(workspace, { recursive: true, force: true });
  });

  it("returns recent items newest-first for an empty prefix and caps the combined results", async () => {
    const completions = (await complete("")) ?? [];
    assert.equal(completions.length, MAX_COMPLETIONS);
    assert.deepEqual(
      completions.slice(0, MAX_RECENT).map(({ value, description }) => [value, description]),
      Array.from({ length: MAX_RECENT }, (_, index) => [`recent:${index + 1}`, `docs/auto-${MAX_RECENT - index - 1}.md`]),
    );
    assert.equal(completions[MAX_RECENT]?.description, "Markdown file");
  });

  it("returns only matching recent selectors without renumbering them", async () => {
    const completions = (await complete("RECENT:2")) ?? [];
    assert.deepEqual(completions.map(({ value }) => value), ["recent:2", "recent:20"]);
  });

  it("fills the limit with matching Markdown paths instead of unrelated recent items", async () => {
    const completions = (await complete("@docs\\sample")) ?? [];
    assert.deepEqual(
      completions.map(({ value }) => value).sort(),
      Array.from({ length: MAX_COMPLETIONS }, (_, index) => `docs/sample-${index.toString().padStart(2, "0")}.md`),
    );
  });

  it("offers .mdx files beside .md files and leaves .txt files out", async () => {
    const mdx = (await complete("docs/mdx-sample")) ?? [];
    assert.deepEqual(
      mdx.map(({ value, description }) => [value, description]),
      [["docs/mdx-sample.mdx", "Markdown file"]],
    );

    const all = (await complete("")) ?? [];
    assert.ok(!all.map(({ value }) => value).includes("docs/sample.txt"));
    assert.ok(all.length <= MAX_COMPLETIONS);
  });

  for (const prefix of ["DoCs/gU", "@dOCS\\gUIDES\\gET"]) {
    it(`completes mixed-case nested prefix ${prefix} without changing the path casing`, async () => {
      const completions = (await complete(prefix)) ?? [];
      assert.deepEqual(completions.map(({ value }) => value), ["docs/Guides/GettingStarted.md"]);
    });
  }

  for (const prefix of ["ΟΣ", "οΣ", "ος", "οσ", "@οΣα/οΣ"]) {
    it(`completes the nested Greek path for ${prefix} without changing the path casing`, async () => {
      const completions = (await complete(prefix)) ?? [];
      assert.deepEqual(completions.map(({ value }) => value), ["ΟΣΑ/ΟΣ-note.md"]);
    });
  }
});

describe("preview autocomplete with unreadable directories", () => {
  /**
   * Deterministic, Windows-compatible failure fixture: mock readdirSync to throw
   * EACCES for one directory (chmod-based fixtures are unreliable on Windows).
   * syncBuiltinESMExports refreshes the named import binding in index.ts.
   */
  function failReaddirFor(target: string): void {
    const original = fs.readdirSync;
    mock.method(fs, "readdirSync", ((path: Parameters<typeof fs.readdirSync>[0], options?: unknown) => {
      if (resolve(String(path)) === target) {
        throw Object.assign(new Error(`EACCES: permission denied, scandir '${target}'`), { code: "EACCES" });
      }
      return (original as (p: typeof path, o?: unknown) => unknown)(path, options);
    }) as typeof fs.readdirSync);
    syncBuiltinESMExports();
  }

  it("keeps recent items and readable sibling files when one directory cannot be read", async (t) => {
    const { handlers, commands } = loadExtensionHarness();
    const complete = commands.get("mdxml:preview")?.getArgumentCompletions;
    assert.ok(complete);
    assert.ok(handlers.session_start);
    assert.ok(handlers.tool_result);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-unreadable-"));
    const lockedDir = join(workspace, "a-locked");
    mkdirSync(lockedDir);
    writeFileSync(join(lockedDir, "hidden.md"), markdownFixture);
    const docsDir = join(workspace, "z-docs");
    mkdirSync(docsDir);
    writeFileSync(join(docsDir, "sibling.md"), markdownFixture);

    const startSession = (cwd: string) => {
      handlers.session_start?.({ type: "session_start", reason: "startup" }, createMockCommandContext(cwd));
    };
    startSession(workspace);
    await handlers.tool_result(readToolResultEvent("call-unreadable", markdownFixture, "docs/unreadable.md"));

    failReaddirFor(lockedDir);
    t.after(() => {
      mock.restoreAll();
      syncBuiltinESMExports();
      startSession(process.cwd());
      rmSync(workspace, { recursive: true, force: true });
    });

    const completions = (await complete("")) ?? [];
    assert.equal(completions[0]?.value, "recent:1");
    assert.equal(completions[0]?.description, "docs/unreadable.md");
    const values = completions.map(({ value }) => value);
    assert.ok(values.includes("z-docs/sibling.md"));
    assert.ok(!values.some((value) => value.startsWith("a-locked/")));
    assert.ok(completions.length <= MAX_COMPLETIONS);

    const prefixed = (await complete("z-docs")) ?? [];
    assert.deepEqual(prefixed.map(({ value }) => value), ["z-docs/sibling.md"]);
  });

  it("still returns recent items when the workspace root itself cannot be read", async (t) => {
    const { handlers, commands } = loadExtensionHarness();
    const complete = commands.get("mdxml:preview")?.getArgumentCompletions;
    assert.ok(complete);
    assert.ok(handlers.session_start);
    assert.ok(handlers.tool_result);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-unreadable-root-"));
    writeFileSync(join(workspace, "sibling.md"), markdownFixture);

    const startSession = (cwd: string) => {
      handlers.session_start?.({ type: "session_start", reason: "startup" }, createMockCommandContext(cwd));
    };
    startSession(workspace);
    await handlers.tool_result(readToolResultEvent("call-unreadable-root", markdownFixture, "docs/root.md"));

    failReaddirFor(resolve(workspace));
    t.after(() => {
      mock.restoreAll();
      syncBuiltinESMExports();
      startSession(process.cwd());
      rmSync(workspace, { recursive: true, force: true });
    });

    const completions = (await complete("")) ?? [];
    assert.equal(completions[0]?.value, "recent:1");
    assert.equal(completions[0]?.description, "docs/root.md");
    assert.ok(completions.every(({ value }) => /^recent:\d+$/.test(value)));
  });
});

describe("preview file paths", () => {
  it("reads cwd-relative paths with @ prefix and Windows separators", async () => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-preview-"));
    const nestedDir = join(workspace, "docs");
    mkdirSync(nestedDir, { recursive: true });
    const filePath = join(nestedDir, "sample.md");
    writeFileSync(filePath, `${markdownFixture}\n# preview sample\n`, "utf8");

    let editorContent = "";
    const ctx = createMockCommandContext(workspace);
    ctx.ui.editor = async (_title, content) => {
      editorContent = content ?? "";
      return undefined;
    };

    await preview.handler("@docs\\sample.md", ctx);
    assert.match(editorContent, /preview sample/);
  });

  it("shows size metadata and warns when the expansion guard skips a short Markdown file", async (t) => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-preview-guard-"));
    t.after(() => rmSync(workspace, { recursive: true, force: true }));
    const markdown = "# Hi";
    writeFileSync(join(workspace, "short.md"), markdown, "utf8");

    const edits: string[] = [];
    const notices: { message: string; level?: string }[] = [];
    const ctx = createMockCommandContext(workspace);
    ctx.ui.editor = async (_title, content) => {
      edits.push(content ?? "");
      return undefined;
    };
    ctx.ui.notify = (message, level) => {
      notices.push({ message, level });
    };

    await preview.handler("short.md", ctx);

    assert.equal(edits.length, 1);
    const summary = /^<mdxml_skipped((?: \w+="[^"]*")+) \/>$/.exec(edits[0]);
    assert.ok(summary, "expected the editor to show a skipped summary");
    const attributes = Object.fromEntries(
      Array.from(summary[1].matchAll(/(\w+)="([^"]*)"/g), ([, key, value]) => [key, value]),
    );
    assert.equal(attributes.skip_category, "expansion_ratio");
    assert.equal(attributes.original_chars, String(markdown.length));
    assert.match(attributes.output_chars ?? "", /^\d+$/);
    const outputChars = Number(attributes.output_chars);
    assert.ok(Number.isSafeInteger(outputChars) && outputChars > 2 * markdown.length);
    assert.equal(attributes.expansion_ratio, String(Number((outputChars / markdown.length).toFixed(2))));
    assert.match(attributes.reason ?? "", /expansion ratio exceeds/);
    assert.deepEqual(notices.filter(({ level }) => level === "warning"), [
      { message: `Preview skipped: ${attributes.reason}`, level: "warning" },
    ]);
  });

  it("writes nothing to stdout when the UI editor is available", async (t) => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-preview-ui-"));
    t.after(() => rmSync(workspace, { recursive: true, force: true }));
    writeFileSync(join(workspace, "sample.md"), markdownFixture, "utf8");

    const { stdout, stderr } = captureConsole(t);
    let editorContent = "";
    const ctx = createMockCommandContext(workspace);
    ctx.ui.editor = async (_title, content) => {
      editorContent = content ?? "";
      return undefined;
    };

    await preview.handler("sample.md", ctx);
    assert.match(editorContent, /<markdown_context/);
    assert.deepEqual(stdout, []);
    assert.deepEqual(stderr, []);
  });
});

describe("preview headless output", () => {
  it("prints the converted XML to stdout for a file path without touching the UI", async (t) => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-headless-"));
    t.after(() => rmSync(workspace, { recursive: true, force: true }));
    writeFileSync(join(workspace, "sample.md"), `${markdownFixture}\n# headless sample\n`, "utf8");

    const { stdout, stderr } = captureConsole(t);
    await preview.handler("sample.md", createHeadlessCommandContext(workspace));

    assert.equal(stdout.length, 1);
    assert.match(stdout[0] ?? "", /^<markdown_context /);
    assert.match(stdout[0] ?? "", /headless sample/);
    assert.deepEqual(stderr, []);
  });

  it("prints the converted XML to stdout for a recent:N target", async (t) => {
    const { handlers, commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);
    await handlers.tool_result?.(
      readToolResultEvent("call-headless", `${markdownFixture}\n<!-- headless recent -->`, "docs/headless.md"),
    );

    const { stdout, stderr } = captureConsole(t);
    await preview.handler("recent:1", createHeadlessCommandContext(process.cwd()));

    assert.equal(stdout.length, 1);
    assert.match(stdout[0] ?? "", /headless recent/);
    assert.deepEqual(stderr, []);
  });

  it("prints the skipped marker to stdout and the reason to stderr on a guard skip", async (t) => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-headless-guard-"));
    t.after(() => rmSync(workspace, { recursive: true, force: true }));
    writeFileSync(join(workspace, "short.md"), "# Hi", "utf8");

    const { stdout, stderr } = captureConsole(t);
    await preview.handler("short.md", createHeadlessCommandContext(workspace));

    assert.equal(stdout.length, 1);
    assert.match(stdout[0] ?? "", /^<mdxml_skipped /);
    assert.match(stdout[0] ?? "", /skip_category="expansion_ratio"/);
    const reason = /reason="([^"]*)"/.exec(stdout[0] ?? "")?.[1];
    assert.ok(reason);
    assert.deepEqual(stderr, [`Preview skipped: ${reason}`]);
  });

  it("reports usage on stderr and nothing on stdout when no argument is given", async (t) => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const { stdout, stderr } = captureConsole(t);
    await preview.handler("  ", createHeadlessCommandContext(process.cwd()));

    assert.deepEqual(stdout, []);
    assert.deepEqual(stderr, ["Usage: /mdxml:preview <path.md|recent:N>"]);
  });

  it("reports a missing recent item on stderr and nothing on stdout", async (t) => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const { stdout, stderr } = captureConsole(t);
    await preview.handler("recent:99", createHeadlessCommandContext(process.cwd()));

    assert.deepEqual(stdout, []);
    assert.deepEqual(stderr, ["No recent Markdown item: recent:99"]);
  });

  it("reports a path read failure on stderr and nothing on stdout", async (t) => {
    const { commands } = loadExtensionHarness();
    const preview = commands.get("mdxml:preview");
    assert.ok(preview);

    const workspace = mkdtempSync(join(tmpdir(), "pi-mdxml-headless-missing-"));
    t.after(() => rmSync(workspace, { recursive: true, force: true }));

    const { stdout, stderr } = captureConsole(t);
    await preview.handler("missing.md", createHeadlessCommandContext(workspace));

    assert.deepEqual(stdout, []);
    assert.equal(stderr.length, 1);
    assert.match(stderr[0] ?? "", /^Failed to read missing\.md: /);
  });
});
