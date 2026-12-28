# Changelog

## Unreleased

### Fixed

- Offer `.mdx` files in `/mdxml:preview` path autocomplete, so suggestions cover every Markdown file the extension can convert; `isMarkdownPath()` and the completer now share one extension check.
- Keep `/mdxml:preview` autocomplete suggestions available when a workspace directory cannot be read: unreadable branches are skipped instead of aborting the scan, so recent items and readable sibling files still appear.
- Complete nested `/mdxml:preview` paths case-insensitively while preserving the original path casing in suggestions.
- Filter `/mdxml:preview` history suggestions by the typed prefix so unrelated `recent:N` entries no longer crowd out Markdown paths.

### Changed

- Update the four Pi SDK development dependencies to 1.10.0 and stage package version 0.1.42.
- Print `/mdxml:preview` output in headless sessions instead of doing nothing: the converted XML (or the `<mdxml_skipped … />` guard marker) goes to stdout and diagnostics go to stderr; the UI editor path is unchanged.
- Stage package version 0.1.40 for headless `/mdxml:preview` output.
- Stage package version 0.1.39 for the `.mdx` preview autocomplete fix.
- Stage package version 0.1.38 for the case-insensitive preview path completion fix.

- Update the four Pi SDK development dependencies to 1.8.0 and stage package version 0.1.37.
- Update the four Pi SDK development dependencies to 1.7.0 and stage package version 0.1.36.
- Refresh the README pinned install example to the latest published npm version, 0.1.29, describe the manual Auto Release dispatch in README and `docs/release.md`, document the full `npm test` and `npm run smoke:pi` commands, update the ROADMAP npm snapshot, and stage package version 0.1.35.
- Update the four Pi SDK development dependencies to 1.6.0 and stage package version 0.1.34.
- Normalize folded and nested Obsidian callouts, including those inside list items, without consuming their body text.
- Add golden fixtures for Obsidian wikilink references, embeds, table/code behavior, and callout edge cases.
- Update Pi SDK development dependencies to 1.5.2 and stage package version 0.1.31.
- Update development dependencies: `typescript` to 7.0.2 and `@types/node` to 26.6.6.
- Pin Pi SDK development dependencies to 1.5.0 and verify compatibility against the actual Pi host.
- Refresh the README pinned install example to the latest published npm version, 0.1.23.

## [0.1.41] - 2026-12-22

### Changed

- Dependabot: chore(deps-dev): bump the npm-dependencies group across 1 directory with 2 updates (#79).

## [0.1.30] - 2026-11-18

### Changed

- Stage this maintenance update without initiating a release or package publication.

## [0.1.24] - 2026-10-12

### Changed

- Pin Pi SDK development dependencies to 1.1.0 and verify compatibility against the actual Pi host.
- Keep release automation manual so merging this version bump cannot trigger a release or publish.

## [0.1.23] - 2026-10-09

### Changed

- Bump the staged package version after the 0.1.22 dependency update.

## [0.1.22] - 2026-10-09

### Changed

- Update Pi SDK development dependencies to 0.99.2 and refresh Node.js type definitions to 24.19.1.

## [0.1.21] - 2026-10-03

### Fixed

- Preserve replacement tokens when converting context files.

## [0.1.20] - 2026-10-01

### Changed

- Replace repeated context-file scanning with a single-pass `replaceAll` operation.

## [0.1.19] - 2026-09-30

### Changed

- Update `@earendil-works/pi-*` dependencies to `0.99.1`.

## [0.1.18] - 2026-09-27

### Changed

- Refresh the README pinned install example and roadmap snapshot to the latest published npm version, `0.1.17`.

## [0.1.17] - 2026-09-22

### Changed

- Refresh README pinned install example to `@0.1.16` so copy-paste installs match the latest npm release.
- Update ROADMAP npm snapshot to reflect 0.1.16 on npm and 0.1.17 staged.

## [0.1.16] - 2026-09-09

### Changed

- Refresh README pinned install example to `@0.1.15` so copy-paste installs match the latest npm release.
- Update ROADMAP npm snapshot to reflect 0.1.15 on npm and 0.1.16 staged.
- Add developer-tooling regression check that README pin example tracks the latest published npm version in ROADMAP.

## [0.1.14] - 2026-08-26

### Changed

- Fix CONTRIBUTING.md watch-mode test command to use `node scripts/run-tests.mjs --watch` instead of the broken `node --experimental-strip-types --test tests/` target.
- Add developer-tooling regression checks for CONTRIBUTING.md and `scripts/run-tests.mjs` coverage.

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.13] - 2026-08-04

### Changed

- Bump package version for the Discord release webhook verification.

## [0.1.10] - 2026-07-02

### Added

- Add `CODE_OF_CONDUCT.md` (Contributor Covenant v2.1) for community guidelines.
- Add `CONTRIBUTING.md` with development setup, PR guidelines, and testing instructions.
- Ship `CODE_OF_CONDUCT.md` and `CONTRIBUTING.md` in the npm package.

### Changed

- Update README package contents table to list the new community files.

## [0.1.9] - 2026-07-01

### Changed

- Align README with the Pi OSS minimal-docs policy: badges, required entrypoint sections, and links.
- Add `docs/usage.md` for commands, runtime hooks, output shape, and safety notes.
- Add `docs/release.md` for Trusted Publishing and tag-to-npm verification details.

## [0.1.8] - 2026-06-27

### Added

- Add `SECURITY.md` with vulnerability reporting policy.
- Ship `CHANGELOG.md` and `SECURITY.md` in the npm package.

### Changed

- README links to `SECURITY.md` and `CHANGELOG.md`.

## [0.1.7] - 2026-06-26

### Changed

- Auto Release now dispatches `publish.yml` after creating a semver tag (`actions: write`).
- Document tag-to-npm publish verification steps in README.

## [0.1.6] - 2026-06-24

### Changed

- Add `ROADMAP.md` with phased goals, template-compliance checklist, and candidate maintenance seeds.
- Link the README to the roadmap.

## [0.1.5] - 2026-06-23

### Changed

- Bound Recent Store eviction and tool metadata retention for long sessions.
- Centralize preview path normalization for `@path`, Windows separators, and cwd-relative paths.
- Add preview/recent-store tests for eviction ordering, autocomplete bounds, and path normalization.

## [0.1.4] - 2026-06-23

### Changed

- Harden CI and release automation: run tests and `npm pack --dry-run` on PR/main.
- Validate package (typecheck, tests, pack dry-run) before auto-release tagging and npm publish.
- Add `pi-package` keyword for Pi package discoverability.

## [0.1.3] - 2026-06-23

### Changed

- Harden Pi runtime hooks with typed extension events and safer optional-field handling.
- Skip non-text tool results without throwing and guard preview/UI commands in non-interactive modes.
- Add runtime hook safety tests for missing context data and image-only tool results.

## [0.1.2] - 2026-06-05

### Changed

- Patch bump to verify npm publish workflow.

## [0.1.1] - 2026-06-04

### Changed

- Added `version:check` PR guard support: package script + `scripts/check-version-bump.mjs`.
- Added CI verification that publishable changes must bump `package.json` and update `CHANGELOG.md` in the same PR.

## [prior releases]

See git history and GitHub releases for earlier changes.
