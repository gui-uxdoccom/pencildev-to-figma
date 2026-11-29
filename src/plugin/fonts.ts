import { FontMappings, FontRef, FontScanEntry, FontWarning, fontKey } from '../../shared/messages'
import { DEFAULT_FONT, FontNeed } from '../core/assets'
import { fontStyleCandidates } from '../core/values'

const COMMON_FAMILIES = ['Inter', 'Roboto', 'Open Sans', 'Noto Sans', 'Lato', 'Poppins', 'Montserrat']

/**
 * Loads fonts for text nodes. A font Figma doesn't have is replaced by the
 * user's mapping, then a similarly named family, then Inter at the same
 * weight; every substitution is recorded once.
 */
export class FontLoader {
  readonly warnings: FontWarning[] = []

  private attempts = new Map<string, Promise<FontName | null>>()
  private resolved = new Map<string, Promise<FontName>>()
  private families: Promise<string[]> | null = null

  constructor(private mappings: FontMappings = {}) {}

  load(need: FontNeed): Promise<FontName> {
    const key = fontKey(need.family, need.style)
    let result = this.resolved.get(key)
    if (!result) {
      result = this.resolve(need)
      this.resolved.set(key, result)
    }
    return result
  }

  private tryLoad(family: string, style: string): Promise<FontName | null> {
    const key = fontKey(family, style)
    let attempt = this.attempts.get(key)
    if (!attempt) {
      const font = { family, style }
      attempt = figma.loadFontAsync(font).then(() => font, () => null)
      this.attempts.set(key, attempt)
    }
    return attempt
  }

  private async firstAvailable(family: string, styles: string[]): Promise<FontName | null> {
    const loaded = await Promise.all(styles.map(s => this.tryLoad(family, s)))
    return loaded.find(Boolean) ?? null
  }

  private async similarFamily(family: string): Promise<string | null> {
    this.families ??= figma.listAvailableFontsAsync()
      .then(fonts => [...new Set(fonts.map(f => f.fontName.family))])
    const families = await this.families
    const wanted = family.toLowerCase()
    const exact = families.find(f => f.toLowerCase() === wanted)
    if (exact) return exact
    const firstWord = wanted.split(/\s+/)[0]
    return families.find(f => f.toLowerCase().startsWith(firstWord)) ?? null
  }

  private async resolve(need: FontNeed): Promise<FontName> {
    const styles = fontStyleCandidates(need.weight, need.italic)
    const original: FontRef = { family: need.family, style: need.style }
    const substitute = (font: FontName) => {
      this.warnings.push({ original, substituted: font })
      return font
    }

    const mapped = this.mappings[fontKey(need.family, need.style)]
    if (mapped) {
      const font = await this.tryLoad(mapped.family, mapped.style)
      if (font) return substitute(font)
    }

    const exact = await this.firstAvailable(need.family, styles)
    if (exact) return exact

    const similar = await this.similarFamily(need.family)
    if (similar && similar !== need.family) {
      const font = await this.firstAvailable(similar, styles)
      if (font) return substitute(font)
    }

    const fallback = (await this.firstAvailable(DEFAULT_FONT, styles))
      ?? (await this.tryLoad(DEFAULT_FONT, 'Regular'))
    if (!fallback) throw new Error(`Could not load "${need.family}" or the fallback font ${DEFAULT_FONT}.`)
    return substitute(fallback)
  }
}

/** Checks which fonts Figma has, and suggests replacements for the rest. */
export async function scanFonts(needs: FontNeed[]): Promise<FontScanEntry[]> {
  const available = new Map<string, Set<string>>()
  for (const { fontName } of await figma.listAvailableFontsAsync()) {
    if (!available.has(fontName.family)) available.set(fontName.family, new Set())
    available.get(fontName.family)!.add(fontName.style)
  }

  return needs.map(need => {
    const styles = fontStyleCandidates(need.weight, need.italic)
    const matchIn = (family: string) => styles.find(s => available.get(family)?.has(s))
    const required = { family: need.family, style: need.style, weight: need.weight, italic: need.italic }
    if (matchIn(need.family)) return { required, available: true, suggestions: [] }

    const suggestions: FontRef[] = []
    const add = (family: string, style: string | undefined) => {
      if (style && !suggestions.some(s => s.family === family)) suggestions.push({ family, style })
    }
    const firstWord = need.family.toLowerCase().split(/\s+/)[0]
    for (const family of available.keys()) {
      if (family !== need.family && family.toLowerCase().startsWith(firstWord)) add(family, matchIn(family))
    }
    for (const family of COMMON_FAMILIES) {
      add(family, matchIn(family) ?? (family === DEFAULT_FONT && available.has(family) ? 'Regular' : undefined))
    }
    return { required, available: false, suggestions }
  })
}
