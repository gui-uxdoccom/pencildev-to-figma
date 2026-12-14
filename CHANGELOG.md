# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Website: anonymous, cookie-free visit counting with Umami, with a note in the footer.

### Changed

- Security policy: the supported version is now the latest release (it still said 1.x), reports go through GitHub's private reporting, and it says what reply to expect.

### Security

- The test workflow now runs with read-only access to the repository.
- Updated the build tools (postcss, fast-uri, nanoid, browserslist, cross-spawn and others) to versions without known security problems. The plugin itself is unchanged.

## [2.0.0] - 2026-11-29

The importer now targets the current `.pen` format (schema 2.26) from pen.dev,
formerly Pencil.dev. Files saved by older versions of the app are upgraded on
load and keep working.

### Added

- Multi-page documents: objects are listed by page and imported to one Figma page per document page.
- Instance overrides: a `ref`'s own properties and its `descendants` overrides (including nested paths such as `ok-button/label`) are applied to the Figma instance.
- `variants` nodes become Figma component sets, and refs pick their variant.
- Variables with themes: `$variable` references resolve to the value for the theme in effect on each subtree.
- `icon` nodes: Lucide, Feather, Phosphor and Material Symbols icons are fetched as SVG and tinted.
- `note` nodes, and labelled placeholders for `script` and `browser` nodes.
- Colour fill objects, blend modes, gradient centre/size, image fit modes (`cover`, `contain`, `stretch`) and image crops.
- `strokeLinecap`, `strokeLinejoin`, per-side stroke widths, `flipX` / `flipY`, ellipse rings and arcs, polygon corner radius, text `href`.
- A "Worth checking" list after each import, naming anything that could not be reproduced exactly.
- Unit tests for the format logic and importer tests that run against a fake Figma API (`npm test`); CI runs typecheck, tests and build.
- A release workflow that attaches the built plugin to each GitHub release.

### Changed

- Frames without a `layout` are horizontal auto-layout frames that fit their content, as the format specifies.
- Imported objects keep their canvas positions instead of being arranged in a row. Re-importing places the new objects beside existing ones.
- A component definition on the canvas is imported as an instance; main components live on the `⚙ Pencil Components` page, laid out in rows.
- Rotation is applied counter-clockwise, matching the format documentation. Earlier versions rotated the other way.
- An instance is imported as plain layers when its overrides replace layers or it sits under a different theme than its component, since a Figma instance cannot express either.
- Format logic moved to `src/core`, shared by the UI and the plugin sandbox.
- The picker lists every top-level object, not only frames and groups.

### Fixed

- Paths were imported as empty vectors: the geometry was read from the wrong property and was not converted to the commands Figma accepts. Paths are now parsed, converted and fitted to the node box.
- Groups lost their own position; their children are now offset correctly.
- Absolutely positioned children of auto-layout frames kept the position auto layout gave them.
- Text that starts with `$` but is not a variable is left as written.
- Local images are matched by their path relative to the `.pen` file, not only by file name.

### Removed

- Rich-text `segments`, `minWidth` / `maxWidth` / `minHeight` / `maxHeight`, which are not part of the format.
- The debug log panel in the result screen, replaced by the "Worth checking" list.

## [1.0.0] - 2026-04-05

First release, written against `.pen` format 2.9.

[2.0.0]: https://github.com/gui-uxdoccom/pencildev-to-figma/compare/a1ef45a...v2.0.0
[1.0.0]: https://github.com/gui-uxdoccom/pencildev-to-figma/commits/a1ef45a
