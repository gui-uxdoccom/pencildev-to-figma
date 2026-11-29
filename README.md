# Another Pencil.dev to Figma Plugin :)

> Because sometimes you just want your Pencil designs in Figma... and you don't want to rebuild them from scratch.

This is a **Figma plugin** that imports `.pen` design files from [pen.dev](https://pen.dev) (formerly Pencil.dev) into Figma — screens, components, images, fonts, auto-layout, and all. Drop your `.pen` file in, pick the screens you want, and watch the magic happen.

Website: https://gui-uxdoccom.github.io/pencildev-to-figma/

---

## What it does

Built against the official [.pen format](https://docs.pen.dev/for-developers/the-pen-format), version **2.26**. Files saved by older versions of the app (back to 2.9) are upgraded on the fly.

- **Reads `.pen` files** directly in the plugin UI — nothing is uploaded anywhere
- **Pages and screens** — every top-level object is listed by page; pick what you want, and it lands in Figma at its canvas position
- **Auto layout** — direction, gap, padding, justify/align, `fill_container`, `fit_content`, absolutely positioned children
- **Components** — `reusable` objects become Figma components on a dedicated page; `ref`s become linked instances with their property and `descendants` overrides applied, including nested instances (`"ok-button/label"`); `variants` become component sets
- **Variables and themes** — `$variable` references are resolved for the theme in effect on each subtree
- **Graphics** — solid/gradient/image fills with blend modes, image crops and fit modes, per-side strokes, dashes, caps and joins, shadows and blurs, rotation and flips
- **Vectors** — SVG path geometry (arcs, relative and shorthand commands) is converted to editable Figma vectors
- **Icons** — Lucide, Feather, Phosphor and Material Symbols icons are fetched as SVG and tinted
- **Fonts** — fonts missing from Figma are flagged before the import so you can choose replacements
- **Images** — remote images are fetched, local ones are read from the folder you drop, and SVG/WebP are converted to PNG (Figma only speaks PNG/JPEG/GIF)

After every import you get a list of anything that could not be reproduced exactly.

## How to use it

1. Clone this repo
2. `npm install`
3. `npm run build`
4. In Figma, go to **Plugins > Development > Import plugin from manifest...**
5. Point it to the `manifest.json` in this repo
6. Open the plugin, drop your `.pen` file (or its folder, to include local images), pick your screens, map any missing fonts, and hit Import

Prefer not to build? Each [release](https://github.com/gui-uxdoccom/pencildev-to-figma/releases) has a zip with `manifest.json` and the built `dist/` — unzip it and import the manifest.

More detail in [SETUP.md](SETUP.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## How it works (the nerdy bit)

```
.pen file (JSON)
     |
     v
 [UI iframe]                         [Plugin sandbox]
  - Parse the file                    - Create Figma nodes
  - Fetch images and icons            - Build components first, then screens
  - Convert image formats             - Apply instance overrides
     |                                      |
     +------------- postMessage ------------+
                         |
                   [src/core]  shared by both, no DOM, no Figma API
                    normalize  ->  old files upgraded to the current schema
                    resolve    ->  variables/themes resolved, refs expanded
```

The plugin runs in two separate runtimes (thanks Figma):
- **UI iframe** — has DOM and network access: reads files, fetches images and icons, shows the React UI
- **Plugin sandbox** — has Figma API access: creates nodes, sets fills, manages pages

Both sides share `src/core`, which turns a document into a *resolved tree*: every variable replaced by its value, every `ref` expanded into the layers it stands for and tagged with the component it came from. The UI uses that tree to know which assets to fetch; the sandbox builds it into Figma one node at a time.

## Tech stack

- TypeScript + React
- Webpack (dual entry: plugin sandbox + UI iframe)
- Figma Plugin API
- Zero runtime dependencies beyond React

## Project structure

```
shared/
  pen.ts                      # .pen format types (schema 2.26)
  messages.ts                 # UI <-> sandbox messages
src/
  core/                       # Pure format logic, shared by both sides
    normalize.ts              # Parse + upgrade files from older app versions
    resolve.ts                # Variables, themes, refs, components, variants
    assets.ts                 # Which images, icons and fonts a selection needs
    svgPath.ts                # SVG path -> Figma vector path, fitted to the node
    affine.ts, color.ts, values.ts
  plugin/                     # Figma sandbox code
    main.ts                   # Entry point, message handling
    importer.ts               # Orchestrates an import
    builder.ts                # Resolved node -> Figma node, instances, overrides
    paints.ts                 # Fills, strokes paints and effects
    fonts.ts, images.ts
  ui/                         # React UI (iframe)
    App.tsx                   # Step-by-step flow
    lib/                      # File reading, image and icon fetching
    screens/
tests/                        # node --test; runs the importer against a fake Figma API
site/                         # GitHub Pages site
```

## Building from source

```bash
npm install
npm run build        # production build -> dist/
npm run dev          # watch mode for development
npm test             # unit + importer tests (no Figma needed)
npm run typecheck
```

## Known limitations

- Mesh gradients become their average colour; shader fills and effects are skipped
- `script` and `browser` objects are imported as labelled placeholders
- Components from other files (`imports`) are not resolved
- Variables are resolved to plain values rather than turned into Figma variables
- An instance whose overrides replace layers, or which sits under a different theme than its component, is imported as plain layers instead of a linked instance
- `space_around` is approximated with Figma's space-between
- Text with both underline and strikethrough keeps only the underline

## The vibe coding disclaimer

This entire plugin was built with **vibe coding** — that beautiful workflow where you describe what you want to an AI and it writes the code while you sip coffee and nod approvingly. Some call it the future of software development. Others call it laziness. We call it *efficient*.

Was every line reviewed by a human? Probably not. Does it work? Surprisingly well, actually.

---

Guil was lazy to write about himself, but you can visit his blog here - https://blog.gui-ux.com or find out about his other hobbie here https://www.dangerglobe.com

---

## License

MIT
