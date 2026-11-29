export interface RGBA { r: number; g: number; b: number; a: number }

/** Parses #RGB, #RGBA, #RRGGBB, #RRGGBBAA and rgb()/rgba(). Returns null for anything else. */
export function parseColor(input: unknown): RGBA | null {
  if (typeof input !== 'string') return null
  const s = input.trim()

  const hex = s.match(/^#([0-9a-f]{3,8})$/i)
  if (hex) {
    let h = hex[1]
    if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return null
    const byte = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255
    return { r: byte(0), g: byte(2), b: byte(4), a: h.length === 8 ? byte(6) : 1 }
  }

  const rgb = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i)
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1
      : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4])
    return { r: +rgb[1] / 255, g: +rgb[2] / 255, b: +rgb[3] / 255, a: alpha }
  }
  return null
}

export function toHex({ r, g, b }: { r: number; g: number; b: number }): string {
  const h = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}
