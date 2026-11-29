/**
 * Coercion helpers for resolved node values. A value can still be a string
 * here when it referenced a variable that does not exist, so everything
 * numeric goes through `num` rather than being trusted.
 */

export function num(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string' && v.trim() !== '' && !v.startsWith('$')) {
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

export function bool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v
  if (v === 'true') return true
  if (v === 'false') return false
  return fallback
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}

export function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

// ── Sizing ───────────────────────────────────────────────────────────────────

export interface Sizing {
  mode: 'fixed' | 'fill' | 'hug' | 'unset'
  /** The fixed size, or the optional fallback of `fill_container(100)` / `fit_content(100)`. */
  value?: number
}

export function parseSizing(v: unknown): Sizing {
  const n = num(v)
  if (n !== undefined) return { mode: 'fixed', value: n }
  if (typeof v !== 'string') return { mode: 'unset' }
  const m = v.match(/^(fill_container|fit_content)(?:\(\s*([\d.]+)\s*\))?$/)
  if (!m) return { mode: 'unset' }
  return {
    mode: m[1] === 'fill_container' ? 'fill' : 'hug',
    value: m[2] !== undefined ? parseFloat(m[2]) : undefined,
  }
}

// ── Fonts ────────────────────────────────────────────────────────────────────

const WEIGHT_NAMES: Record<string, number> = {
  thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300,
  normal: 400, regular: 400, medium: 500, semibold: 600, demibold: 600,
  bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900,
}

export function parseFontWeight(w: unknown): number {
  const n = num(w)
  if (n !== undefined) return n
  if (typeof w !== 'string') return 400
  return WEIGHT_NAMES[w.toLowerCase().replace(/[\s_-]/g, '')] ?? 400
}

const WEIGHT_STYLES: Record<number, string[]> = {
  100: ['Thin', 'Hairline', 'ExtraLight', 'Extra Light'],
  200: ['ExtraLight', 'Extra Light', 'UltraLight', 'Ultra Light', 'Light'],
  300: ['Light', 'Semilight'],
  400: ['Regular', 'Normal', 'Book', 'Roman'],
  500: ['Medium'],
  600: ['SemiBold', 'Semi Bold', 'Semibold', 'DemiBold', 'Demi Bold', 'Bold'],
  700: ['Bold'],
  800: ['ExtraBold', 'Extra Bold', 'UltraBold', 'Ultra Bold', 'Heavy'],
  900: ['Black', 'Heavy'],
}

/** Candidate Figma style names for a CSS-style weight, most likely first. */
export function fontStyleCandidates(weight: number, italic: boolean): string[] {
  const rounded = Math.min(900, Math.max(100, Math.round(weight / 100) * 100))
  const base = WEIGHT_STYLES[rounded]
  if (!italic) return base
  return [...base.map(s => (s === 'Regular' ? 'Italic' : `${s} Italic`)), 'Italic']
}
