import { AffineTransform } from '../../shared/pen'

/** 2×3 affine matrix in Figma's row layout: [[m00, m01, tx], [m10, m11, ty]]. */
export type Matrix = [[number, number, number], [number, number, number]]

export const IDENTITY: Matrix = [[1, 0, 0], [0, 1, 0]]

/** a ∘ b — applies b first, then a. */
export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    [
      a[0][0] * b[0][0] + a[0][1] * b[1][0],
      a[0][0] * b[0][1] + a[0][1] * b[1][1],
      a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2],
    ],
    [
      a[1][0] * b[0][0] + a[1][1] * b[1][0],
      a[1][0] * b[0][1] + a[1][1] * b[1][1],
      a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2],
    ],
  ]
}

/** Returns null when the matrix is singular. */
export function invert(m: Matrix): Matrix | null {
  const [[a, c, tx], [b, d, ty]] = m
  const det = a * d - b * c
  if (Math.abs(det) < 1e-12) return null
  return [
    [d / det, -c / det, (c * ty - d * tx) / det],
    [-b / det, a / det, (b * tx - a * ty) / det],
  ]
}

export function fromPenTransform(t: AffineTransform): Matrix {
  return [[t[0], t[2], t[4]], [t[1], t[3], t[5]]]
}

/**
 * Matrix placing a node at (x, y), rotated `degrees` counter-clockwise around
 * its top-left corner and optionally mirrored inside its own w×h box.
 */
export function placement(
  x: number, y: number, degrees: number,
  flipX: boolean, flipY: boolean, w: number, h: number,
): Matrix {
  const rad = (degrees * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  let m: Matrix = [[cos, sin, x], [-sin, cos, y]]
  if (flipX) m = multiply(m, [[-1, 0, w], [0, 1, 0]])
  if (flipY) m = multiply(m, [[1, 0, 0], [0, -1, h]])
  return m
}

/**
 * Figma `gradientTransform` for a .pen gradient.
 *
 * .pen: `center` and `size` are normalised to the bounding box, `rotation` is
 * degrees counter-clockwise with 0° pointing up. A linear gradient runs along
 * that direction for `size.height`; radial/angular gradients use size as the
 * ellipse diameters.
 *
 * Figma: the transform maps the node's unit square into gradient space, where
 * a linear gradient runs from (0, .5) to (1, .5) and radial/angular gradients
 * are centred on (.5, .5) with radius .5.
 */
export function gradientTransform(
  kind: 'linear' | 'radial' | 'angular',
  rotation: number, cx: number, cy: number, width: number, height: number,
): Matrix {
  const rad = (rotation * Math.PI) / 180
  const dx = -Math.sin(rad)
  const dy = -Math.cos(rad)
  // Perpendicular to (dx, dy), rotated clockwise on screen.
  const px = -dy
  const py = dx

  let toNode: Matrix
  if (kind === 'linear') {
    const sx = cx - (dx * height) / 2
    const sy = cy - (dy * height) / 2
    toNode = [
      [dx * height, px, sx - px / 2],
      [dy * height, py, sy - py / 2],
    ]
  } else if (kind === 'radial') {
    toNode = [
      [px * width, dx * height, cx - (px * width) / 2 - (dx * height) / 2],
      [py * width, dy * height, cy - (py * width) / 2 - (dy * height) / 2],
    ]
  } else {
    toNode = [
      [dx * height, px * width, cx - (dx * height) / 2 - (px * width) / 2],
      [dy * height, py * width, cy - (dy * height) / 2 - (py * width) / 2],
    ]
  }
  return invert(toNode) ?? IDENTITY
}
