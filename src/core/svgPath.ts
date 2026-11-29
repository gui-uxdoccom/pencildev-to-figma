/**
 * SVG path handling for `path` nodes.
 *
 * Figma's `vectorPaths` only understands absolute M / L / Q / C / Z commands,
 * and a .pen path is drawn by stretching its geometry (its `viewBox`, or its
 * tight bounding box when there is none) over the node's width × height. So
 * paths are parsed, converted to that command subset, and rescaled here.
 */

export type Segment =
  | { cmd: 'M' | 'L'; p: number[] }
  | { cmd: 'Q'; p: number[] }
  | { cmd: 'C'; p: number[] }
  | { cmd: 'Z'; p: number[] }

const ARG_COUNT: Record<string, number> = {
  M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0,
}

/** Parses an SVG path string into absolute M/L/Q/C/Z segments. */
export function parsePath(d: string): Segment[] {
  const out: Segment[] = []
  let i = 0
  let x = 0, y = 0          // current point
  let startX = 0, startY = 0 // start of the current subpath
  type Control = { x: number; y: number; kind: 'C' | 'Q' }
  let prevCtrl = null as Control | null

  const skipSeparators = () => {
    while (i < d.length && /[\s,]/.test(d[i])) i++
  }
  const readNumber = (): number | null => {
    skipSeparators()
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(d.slice(i, i + 40))
    if (!m) return null
    i += m[0].length
    return parseFloat(m[0])
  }
  // Arc flags are single digits that may be written without separators ("a1 1 0 011 1").
  const readFlag = (): number | null => {
    skipSeparators()
    if (d[i] === '0' || d[i] === '1') return d[i++] === '1' ? 1 : 0
    return null
  }

  let command = ''
  while (true) {
    skipSeparators()
    if (i >= d.length) break

    if (/[a-zA-Z]/.test(d[i])) {
      command = d[i++]
    } else if (!command) {
      break // garbage before the first command
    } else if (command === 'M') {
      command = 'L' // implicit lineto after a moveto
    } else if (command === 'm') {
      command = 'l'
    }

    const upper = command.toUpperCase()
    const count = ARG_COUNT[upper]
    if (count === undefined) break
    const relative = command !== upper

    const args: number[] = []
    let ok = true
    for (let k = 0; k < count; k++) {
      const v = upper === 'A' && (k === 3 || k === 4) ? readFlag() : readNumber()
      if (v === null) { ok = false; break }
      args.push(v)
    }
    if (!ok) break

    const ax = (v: number) => (relative ? x + v : v)
    const ay = (v: number) => (relative ? y + v : v)
    let ctrl = null as Control | null

    switch (upper) {
      case 'M':
        x = ax(args[0]); y = ay(args[1])
        startX = x; startY = y
        out.push({ cmd: 'M', p: [x, y] })
        break
      case 'L':
        x = ax(args[0]); y = ay(args[1])
        out.push({ cmd: 'L', p: [x, y] })
        break
      case 'H':
        x = ax(args[0])
        out.push({ cmd: 'L', p: [x, y] })
        break
      case 'V':
        y = ay(args[0])
        out.push({ cmd: 'L', p: [x, y] })
        break
      case 'C': {
        const p = [ax(args[0]), ay(args[1]), ax(args[2]), ay(args[3]), ax(args[4]), ay(args[5])]
        out.push({ cmd: 'C', p })
        ctrl = { x: p[2], y: p[3], kind: 'C' }
        x = p[4]; y = p[5]
        break
      }
      case 'S': {
        const c1x = prevCtrl?.kind === 'C' ? 2 * x - prevCtrl.x : x
        const c1y = prevCtrl?.kind === 'C' ? 2 * y - prevCtrl.y : y
        const p = [c1x, c1y, ax(args[0]), ay(args[1]), ax(args[2]), ay(args[3])]
        out.push({ cmd: 'C', p })
        ctrl = { x: p[2], y: p[3], kind: 'C' }
        x = p[4]; y = p[5]
        break
      }
      case 'Q': {
        const p = [ax(args[0]), ay(args[1]), ax(args[2]), ay(args[3])]
        out.push({ cmd: 'Q', p })
        ctrl = { x: p[0], y: p[1], kind: 'Q' }
        x = p[2]; y = p[3]
        break
      }
      case 'T': {
        const cx = prevCtrl?.kind === 'Q' ? 2 * x - prevCtrl.x : x
        const cy = prevCtrl?.kind === 'Q' ? 2 * y - prevCtrl.y : y
        const p = [cx, cy, ax(args[0]), ay(args[1])]
        out.push({ cmd: 'Q', p })
        ctrl = { x: cx, y: cy, kind: 'Q' }
        x = p[2]; y = p[3]
        break
      }
      case 'A': {
        const ex = ax(args[5]), ey = ay(args[6])
        for (const p of arcToCubics(x, y, args[0], args[1], args[2], args[3] === 1, args[4] === 1, ex, ey)) {
          out.push(p.length === 2 ? { cmd: 'L', p } : { cmd: 'C', p })
        }
        x = ex; y = ey
        break
      }
      case 'Z':
        out.push({ cmd: 'Z', p: [] })
        x = startX; y = startY
        break
    }
    prevCtrl = ctrl
  }
  return out
}

/**
 * Converts an SVG elliptical arc to cubic béziers (SVG 1.1 implementation
 * notes, F.6). Returns point lists: 6 numbers per cubic, or a single
 * 2-number line when the arc degenerates.
 */
function arcToCubics(
  x1: number, y1: number, rx: number, ry: number, rotation: number,
  largeArc: boolean, sweep: boolean, x2: number, y2: number,
): number[][] {
  if (x1 === x2 && y1 === y2) return []
  rx = Math.abs(rx); ry = Math.abs(ry)
  if (rx === 0 || ry === 0) return [[x2, y2]]

  const phi = (rotation * Math.PI) / 180
  const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi)

  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2
  const x1p = cosPhi * dx + sinPhi * dy
  const y1p = -sinPhi * dx + cosPhi * dy

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
  if (lambda > 1) {
    const s = Math.sqrt(lambda)
    rx *= s; ry *= s
  }

  const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
  const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p
  let factor = Math.sqrt(Math.max(0, numerator / denominator))
  if (largeArc === sweep) factor = -factor
  const cxp = (factor * rx * y1p) / ry
  const cyp = (-factor * ry * x1p) / rx

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2

  const angle = (ux: number, uy: number, vx: number, vy: number) =>
    Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
  if (!sweep && delta > 0) delta -= 2 * Math.PI
  if (sweep && delta < 0) delta += 2 * Math.PI

  const pieces = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9))
  const step = delta / pieces
  const k = (4 / 3) * Math.tan(step / 4)
  const point = (t: number, dxu: number, dyu: number) => {
    // Point on the unit circle at angle t, offset by (dxu, dyu), mapped to the ellipse.
    const ux = Math.cos(t) + dxu, uy = Math.sin(t) + dyu
    return [cosPhi * rx * ux - sinPhi * ry * uy + cx, sinPhi * rx * ux + cosPhi * ry * uy + cy]
  }

  const out: number[][] = []
  for (let n = 0; n < pieces; n++) {
    const t1 = theta1 + n * step
    const t2 = t1 + step
    const c1 = point(t1, -k * Math.sin(t1), k * Math.cos(t1))
    const c2 = point(t2, k * Math.sin(t2), -k * Math.cos(t2))
    const end = n === pieces - 1 ? [x2, y2] : point(t2, 0, 0)
    out.push([...c1, ...c2, ...end])
  }
  return out
}

export interface Box { x: number; y: number; width: number; height: number }

/** Tight bounding box, including bézier extrema. Null for an empty path. */
export function pathBounds(segments: Segment[]): Box | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const add = (px: number, py: number) => {
    if (px < minX) minX = px
    if (px > maxX) maxX = px
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }
  // Parameter values in (0, 1) where a cubic's derivative is zero on one axis.
  const cubicExtrema = (p0: number, p1: number, p2: number, p3: number): number[] => {
    const a = -p0 + 3 * p1 - 3 * p2 + p3
    const b = 2 * (p0 - 2 * p1 + p2)
    const c = p1 - p0
    const ts: number[] = []
    if (Math.abs(a) < 1e-12) {
      if (Math.abs(b) > 1e-12) ts.push(-c / b)
    } else {
      const disc = b * b - 4 * a * c
      if (disc >= 0) {
        const root = Math.sqrt(disc)
        ts.push((-b + root) / (2 * a), (-b - root) / (2 * a))
      }
    }
    return ts.filter(t => t > 0 && t < 1)
  }
  const cubicAt = (p0: number, p1: number, p2: number, p3: number, t: number) => {
    const u = 1 - t
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
  }

  let x = 0, y = 0, startX = 0, startY = 0
  for (const s of segments) {
    if (s.cmd === 'M') {
      x = startX = s.p[0]; y = startY = s.p[1]
      add(x, y)
    } else if (s.cmd === 'L') {
      x = s.p[0]; y = s.p[1]
      add(x, y)
    } else if (s.cmd === 'Z') {
      x = startX; y = startY
    } else {
      // Elevate quadratics to cubics so one extrema routine covers both.
      const c = s.cmd === 'C' ? s.p : [
        x + (2 / 3) * (s.p[0] - x), y + (2 / 3) * (s.p[1] - y),
        s.p[2] + (2 / 3) * (s.p[0] - s.p[2]), s.p[3] + (2 / 3) * (s.p[1] - s.p[3]),
        s.p[2], s.p[3],
      ]
      for (const t of cubicExtrema(x, c[0], c[2], c[4])) add(cubicAt(x, c[0], c[2], c[4], t), cubicAt(y, c[1], c[3], c[5], t))
      for (const t of cubicExtrema(y, c[1], c[3], c[5])) add(cubicAt(x, c[0], c[2], c[4], t), cubicAt(y, c[1], c[3], c[5], t))
      x = c[4]; y = c[5]
      add(x, y)
    }
  }
  if (minX === Infinity) return null
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function serializePath(segments: Segment[]): string {
  const f = (n: number) => String(Math.round(n * 1000) / 1000)
  return segments.map(s => (s.p.length ? `${s.cmd} ${s.p.map(f).join(' ')}` : s.cmd)).join(' ')
}

export interface FittedPath {
  /** Path data using only M/L/Q/C/Z, with its bounding box starting at (0, 0). */
  data: string
  /** Where that bounding box sits inside the node's box. */
  offsetX: number
  offsetY: number
  width: number
  height: number
}

/**
 * Fits path geometry into a node box. `viewBox` (or the path's own bounds
 * when absent) is stretched over `width` × `height`; a missing size keeps the
 * geometry's natural scale on that axis.
 */
export function fitPath(
  geometry: string,
  width: number | undefined,
  height: number | undefined,
  viewBox?: number[],
): FittedPath | null {
  const segments = parsePath(geometry)
  const bounds = pathBounds(segments)
  if (!bounds) return null

  const source: Box = viewBox && viewBox.length === 4
    ? { x: viewBox[0], y: viewBox[1], width: viewBox[2], height: viewBox[3] }
    : bounds
  const sx = width !== undefined && source.width > 0 ? width / source.width : 1
  const sy = height !== undefined && source.height > 0 ? height / source.height : 1

  const offsetX = (bounds.x - source.x) * sx
  const offsetY = (bounds.y - source.y) * sy
  const fitted = segments.map(s => ({
    cmd: s.cmd,
    p: s.p.map((v, i) => (i % 2 === 0 ? (v - bounds.x) * sx : (v - bounds.y) * sy)),
  })) as Segment[]

  return {
    data: serializePath(fitted),
    offsetX,
    offsetY,
    width: bounds.width * sx,
    height: bounds.height * sy,
  }
}
