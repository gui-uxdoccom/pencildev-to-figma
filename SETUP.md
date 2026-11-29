# Setting up Pencil to Figma in Figma

This guide covers two ways to load the plugin: running it locally from source (recommended for development and testing) or installing it from the Figma Community once it is published.

---

## Option A — Load locally from source (development / self-hosted)

This is the method to use while testing before the plugin is published.

### 1. Build the plugin

```bash
cd pencil-to-figma
npm install
npm run build
```

After the build, confirm that `dist/main.js` and `dist/ui.html` exist.

### 2. Open Figma and navigate to plugin management

- In the **Figma desktop app**, open any file
- Click the Figma logo (top-left) → **Plugins** → **Development** → **Import plugin from manifest…**

> **Browser users:** open any Figma file → Main menu (hamburger icon, top-left) → **Plugins** → **Development** → **Import plugin from manifest…**

### 3. Select the manifest file

In the file picker that appears, navigate to the `pencil-to-figma/` folder and select **`manifest.json`**.

Figma will register the plugin under **Plugins → Development**.

### 4. Run the plugin

- Open a Figma file where you want to import your design
- Main menu → **Plugins** → **Development** → **Pencil to Figma**

The plugin UI will open as a panel.

---

## Option B — Install from Figma Community (once published)

> This option will be available after the plugin passes Figma's review process.

1. Go to [figma.com/community](https://figma.com/community) and search for **Pencil to Figma**
2. Click **Install**
3. Open any Figma file → Main menu → **Plugins** → **Pencil to Figma**

---

## Using the plugin

1. **Load a file** — drop a `.pen` file onto the plugin, or drop the folder it lives in so that local images (`./images/…`) are included
2. **Pick what to import** — every top-level object on the canvas is listed, grouped by page; all are selected by default
3. **Check fonts** — fonts missing from Figma are listed with suggested replacements
4. **Review the result** — the summary lists replaced fonts and anything that could not be imported exactly (missing images, unsupported fills, and so on)
5. **Find your design** — Figma switches to a page named after your `.pen` file (one per page for multi-page documents). Components are placed on a separate `⚙ Pencil Components` page, and the design uses instances of them.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Plugin doesn't appear in the menu | Manifest not loaded or build not run | Re-run `npm run build`, re-import manifest |
| "Image … could not be loaded" | A local image was not dropped with the file, or a remote URL is gone or blocks cross-origin requests | Drop the whole folder instead of only the `.pen` file, or embed remote images first with `node scripts/embed-images.js design.pen` |
| "The icon … could not be downloaded" | No network access, or the icon name does not exist in the current release of that icon library | Check the icon name; an empty frame of the right size is left in its place |
| Text renders in Inter | The font is not available in Figma | Install the font, or pick a replacement on the font step |
| An instance arrived as plain frames | Its overrides replace layers, or it sits under a different theme than its component — Figma instances cannot express either | Expected; the layers match the design, they are just not linked |
| Plugin UI is blank | Build output is missing or stale | Delete `dist/` and run `npm run build` again |

---

## Re-building after changes

The plugin UI is fully inlined into `dist/ui.html` at build time. Any change to `src/` requires a rebuild:

```bash
npm run build
```

Figma picks up the new `dist/` files automatically on the next plugin invocation — no need to re-import the manifest.

For continuous development:

```bash
npm run dev   # webpack watch mode
```

Changes are picked up when you close and reopen the plugin panel in Figma.
