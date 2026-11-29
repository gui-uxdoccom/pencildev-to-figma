import { BlendMode as PenBlendMode } from '../../shared/pen'
import { fromPenTransform, gradientTransform, invert, multiply, Matrix } from '../core/affine'
import { parseColor, RGBA } from '../core/color'
import { asArray, bool, num, str } from '../core/values'
import { ImageStore } from './images'

export interface PaintContext {
  images: ImageStore
  warn: (message: string) => void
}

const BLEND_MODES: Record<PenBlendMode, BlendMode> = {
  normal: 'NORMAL', darken: 'DARKEN', multiply: 'MULTIPLY', linearBurn: 'LINEAR_BURN',
  colorBurn: 'COLOR_BURN', light: 'LIGHTEN', screen: 'SCREEN', linearDodge: 'LINEAR_DODGE',
  colorDodge: 'COLOR_DODGE', overlay: 'OVERLAY', softLight: 'SOFT_LIGHT', hardLight: 'HARD_LIGHT',
  difference: 'DIFFERENCE', exclusion: 'EXCLUSION', hue: 'HUE', saturation: 'SATURATION',
  color: 'COLOR', luminosity: 'LUMINOSITY',
}

const blend = (mode: unknown): BlendMode => BLEND_MODES[mode as PenBlendMode] ?? 'NORMAL'
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const PLACEHOLDER_GREY: SolidPaint = { type: 'SOLID', color: { r: 0.8, g: 0.8, b: 0.8 } }

function solid(color: RGBA, blendMode?: unknown): SolidPaint {
  return { type: 'SOLID', color: { r: color.r, g: color.g, b: color.b }, opacity: color.a, blendMode: blend(blendMode) }
}

function gradientPaint(fill: any): GradientPaint | null {
  const stops: ColorStop[] = []
  for (const stop of asArray<any>(fill.colors)) {
    const color = parseColor(stop?.color)
    if (color) stops.push({ position: clamp01(num(stop.position) ?? 0), color })
  }
  if (stops.length === 0) return null
  if (stops.length === 1) stops.push({ ...stops[0], position: 1 })
  stops.sort((a, b) => a.position - b.position)

  const kind: 'linear' | 'radial' | 'angular' =
    fill.gradientType === 'radial' || fill.gradientType === 'angular' ? fill.gradientType : 'linear'
  return {
    type: kind === 'linear' ? 'GRADIENT_LINEAR' : kind === 'radial' ? 'GRADIENT_RADIAL' : 'GRADIENT_ANGULAR',
    gradientStops: stops,
    gradientTransform: gradientTransform(
      kind,
      num(fill.rotation) ?? 0,
      num(fill.center?.x) ?? 0.5,
      num(fill.center?.y) ?? 0.5,
      num(fill.size?.width) ?? 1,
      num(fill.size?.height) ?? 1,
    ),
    opacity: clamp01(num(fill.opacity) ?? 1),
    blendMode: blend(fill.blendMode),
  }
}

/**
 * An image fill. `transform` crops the image: it maps normalised image
 * coordinates into the crop's unit box, and the mode then fits that crop into
 * the shape. Figma's CROP mode wants the opposite mapping (node → image).
 */
async function imagePaint(fill: any, box: { width: number; height: number } | undefined, ctx: PaintContext): Promise<Paint | null> {
  const url = str(fill.url)
  if (!url) return null
  const image = ctx.images.get(url)
  if (!image) return PLACEHOLDER_GREY

  const base = { type: 'IMAGE' as const, imageHash: image.hash, opacity: clamp01(num(fill.opacity) ?? 1), blendMode: blend(fill.blendMode) }
  const mode = fill.mode ?? 'cover'
  const crop: Matrix | null = Array.isArray(fill.transform) && fill.transform.length === 6
    ? invert(fromPenTransform(fill.transform))
    : null

  if (mode === 'tile') return { ...base, scaleMode: 'TILE' }
  if (mode === 'stretch') {
    return { ...base, scaleMode: 'CROP', imageTransform: crop ?? [[1, 0, 0], [0, 1, 0]] }
  }
  if (!crop) return { ...base, scaleMode: mode === 'contain' ? 'FIT' : 'FILL' }
  if (mode === 'contain' || !box || box.width <= 0 || box.height <= 0) {
    ctx.warn('An image crop could not be reproduced exactly; the whole image is shown instead.')
    return { ...base, scaleMode: mode === 'contain' ? 'FIT' : 'FILL' }
  }

  // Cover: show the centred part of the crop that has the node's aspect ratio.
  const size = await image.getSizeAsync()
  const cropAspect = (size.width * Math.abs(crop[0][0])) / (size.height * Math.abs(crop[1][1]) || 1)
  const nodeAspect = box.width / box.height
  const fx = cropAspect > nodeAspect ? nodeAspect / cropAspect : 1
  const fy = cropAspect > nodeAspect ? 1 : cropAspect / nodeAspect
  const nodeToCrop: Matrix = [[fx, 0, (1 - fx) / 2], [0, fy, (1 - fy) / 2]]
  return { ...base, scaleMode: 'CROP', imageTransform: multiply(crop, nodeToCrop) }
}

/** Converts a .pen `fill` / `stroke` value into Figma paints. */
export async function toPaints(
  fills: unknown,
  ctx: PaintContext,
  box?: { width: number; height: number },
): Promise<Paint[]> {
  const paints: Paint[] = []
  for (const fill of asArray<any>(fills as any)) {
    if (typeof fill === 'string') {
      const color = parseColor(fill)
      if (color) paints.push(solid(color))
      else ctx.warn(`A colour value could not be read ("${fill}") and was skipped.`)
      continue
    }
    if (!fill || typeof fill !== 'object' || !bool(fill.enabled, true)) continue

    if (fill.type === 'color') {
      const color = parseColor(fill.color)
      if (color) paints.push(solid(color, fill.blendMode))
    } else if (fill.type === 'gradient') {
      const paint = gradientPaint(fill)
      if (paint) paints.push(paint)
    } else if (fill.type === 'image') {
      const paint = await imagePaint(fill, box, ctx)
      if (paint) paints.push(paint)
    } else if (fill.type === 'mesh_gradient') {
      // Figma has no mesh gradients: use the average colour so the layer keeps its tone.
      const colors = asArray<any>(fill.colors).map(parseColor).filter(Boolean) as RGBA[]
      if (colors.length > 0) {
        const avg = (pick: (c: RGBA) => number) => colors.reduce((sum, c) => sum + pick(c), 0) / colors.length
        const paint = solid({ r: avg(c => c.r), g: avg(c => c.g), b: avg(c => c.b), a: avg(c => c.a) }, fill.blendMode)
        paints.push({ ...paint, opacity: (paint.opacity ?? 1) * clamp01(num(fill.opacity) ?? 1) })
      }
      ctx.warn('Mesh gradients are not available in Figma; they were replaced by their average colour.')
    } else if (fill.type === 'shader') {
      ctx.warn('Shader fills cannot be imported and were skipped.')
    }
  }
  return paints
}

/** Converts a .pen `effect` value into Figma effects. */
export function toEffects(effects: unknown, warn: (message: string) => void): Effect[] {
  const out: Effect[] = []
  for (const effect of asArray<any>(effects as any)) {
    if (!effect || typeof effect !== 'object') continue
    const visible = bool(effect.enabled, true)

    if (effect.type === 'shadow') {
      const color = parseColor(effect.color) ?? { r: 0, g: 0, b: 0, a: 0.25 }
      out.push({
        type: effect.shadowType === 'inner' ? 'INNER_SHADOW' : 'DROP_SHADOW',
        color,
        offset: { x: num(effect.offset?.x) ?? 0, y: num(effect.offset?.y) ?? 0 },
        radius: Math.max(0, num(effect.blur) ?? 0),
        spread: num(effect.spread) ?? 0,
        visible,
        blendMode: blend(effect.blendMode),
      })
    } else if (effect.type === 'blur' || effect.type === 'background_blur') {
      out.push({
        type: effect.type === 'blur' ? 'LAYER_BLUR' : 'BACKGROUND_BLUR',
        radius: Math.max(0, num(effect.radius) ?? 0),
        visible,
      } as BlurEffect)
    } else if (effect.type === 'shader') {
      warn('Shader effects cannot be imported and were skipped.')
    }
  }
  return out
}
