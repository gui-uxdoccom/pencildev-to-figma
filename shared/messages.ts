/** Messages exchanged between the UI iframe and the plugin sandbox. */

/** Image URL (as written in the .pen file) → base64 data URI. */
export type ImageMap = Record<string, string>

/** Icon key (see `iconKey` in core/assets) → SVG source. */
export type IconMap = Record<string, string>

export interface FontRef {
  family: string
  style: string
}

export interface FontRequirement extends FontRef {
  weight: number
  italic: boolean
}

export interface FontScanEntry {
  required: FontRequirement
  available: boolean
  suggestions: FontRef[]
}

/** Keyed by `fontKey(family, style)`. */
export type FontMappings = Record<string, FontRef>

export const fontKey = (family: string, style: string) => `${family}::${style}`

// ── UI → plugin ──────────────────────────────────────────────────────────────

export type UIMessage =
  | { type: 'SCAN_FONTS'; document: unknown; selectedIds: string[] }
  | {
      type: 'IMPORT'
      fileName: string
      document: unknown
      selectedIds: string[]
      images: ImageMap
      icons: IconMap
      fontMappings: FontMappings
    }
  | { type: 'CLOSE' }

// ── Plugin → UI ──────────────────────────────────────────────────────────────

export type ProgressPhase = 'assets' | 'components' | 'screens'

export interface ProgressMessage {
  type: 'PROGRESS'
  phase: ProgressPhase
  step: string
  current: number
  total: number
}

export interface FontWarning {
  original: FontRef
  substituted: FontRef
}

export interface DoneMessage {
  type: 'DONE'
  screensImported: number
  componentsCreated: number
  pageNames: string[]
  fontWarnings: FontWarning[]
  /** Deduplicated, human-readable notes about anything that could not be imported faithfully. */
  warnings: string[]
}

export type PluginMessage =
  | ProgressMessage
  | DoneMessage
  | { type: 'FONT_SCAN_RESULT'; entries: FontScanEntry[] }
  | { type: 'ERROR'; message: string }
