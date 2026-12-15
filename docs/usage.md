# Usage

This document covers runtime behavior, commands, and output shape for `pi-mdxml-context`.

## How it works

The extension uses Pi runtime hooks:

- `before_agent_start` converts loaded Markdown context files.
- `tool_result` tracks recently-read Markdown content.
- `context` converts Markdown tool results only in the provider-bound context.

Send-time conversion affects only the model request. Saved session history still contains the original Markdown.

Pi loads the extension from `package.json`:

```json
{
  "pi": {
    "extensions": ["./index.ts"]
  }
}
```

## Commands

| Command | Description |
| --- | --- |
| `/mdxml:on` | Enable send-time conversion. |
| `/mdxml:off` | Disable send-time conversion. |
| `/mdxml:status` | Show conversion state and recent stats. |
| `/mdxml:preview path/to/file.md` | Preview XML-like output for a Markdown file. |
| `/mdxml:preview recent:1` | Preview XML-like output for the most recent Markdown tool result. |

Preview arguments support completion for Markdown paths and `recent:N` targets.

### Preview with send-time conversion off

In interactive Pi, run these commands in order, replacing the example path with a Markdown file relative to your working directory:

```text
/mdxml:off
/mdxml:preview path/to/file.md
```

The XML-like output opens in a local preview editor. Previewing does not re-enable send-time conversion, send the preview to the model, or rewrite saved session history. Edits in the preview editor are not saved back to the file.

In a headless or RPC session (no UI), `/mdxml:preview` prints the result instead of opening the editor: the converted XML goes to stdout on success, and an Expansion Guard skip prints the `<mdxml_skipped … />` marker to stdout plus a one-line reason on stderr. Usage, missing-recent-item and file-read-failure messages go to stderr, so stdout stays the preview document only.

## Output shape

Example root element:

```xml
<markdown_context source="tool_result" path="docs/example.md" tool="read" original_format="markdown" converted_by="pi-mdxml-context">
  <section depth="1" title="Example">
    <paragraph>Hello <strong>world</strong>.</paragraph>
  </section>
</markdown_context>
```

The output is strict-ish XML: a single root, escaped text, escaped attributes, and fixed tag names. Schema validation is intentionally out of scope for the first version.

## Safety notes

- Conversion is enabled by default after the extension loads.
- `/mdxml:off` immediately disables send-time conversion of loaded context files and Markdown tool results. Local previews still work.
- The extension does not rewrite saved session messages.
- The Expansion Guard still applies to previews as well as send-time conversion. Conversion is skipped if it exceeds 50,000 output characters or a 2.0× expansion ratio. When that happens in a preview, Pi shows a warning and the editor displays a `<mdxml_skipped … />` marker instead of converted XML.

## Local development install

Clone or copy this project into a Pi extension location, for example:

```text
.pi/extensions/pi-mdxml-context/
```

Then install dependencies and reload Pi:

```sh
npm install
```

```text
/reload
```

## Development commands

From the repository root:

```bash
npm install
npm run check   # TypeScript type check
npm test        # focused tests plus smoke-contract regression tests
npm run smoke:pi # actual installed Pi host/load, preview, error, reload, and native-shell smoke
node scripts/run-tests.mjs              # Run every tests/*.test.ts and tests/*.test.mjs via glob
node scripts/run-tests.mjs --watch      # Watch mode (do not pass bare tests/)
node tests/generate-golden.mjs          # Regenerate tests/fixtures/*.expected.xml
```

`node --experimental-strip-types --test tests/` treats `tests/` as a single file and fails. Use `npm test`, `node scripts/run-tests.mjs`, or `node --experimental-strip-types --test tests/*.test.ts` instead.
