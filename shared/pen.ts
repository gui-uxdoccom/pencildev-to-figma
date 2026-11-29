/**
 * Types for the .pen document format (pen.dev, formerly Pencil.dev).
 *
 * Mirrors the official schema, currently version 2.26:
 * https://docs.pen.dev/for-developers/the-pen-format
 *
 * Nodes are typed as one broad interface rather than a strict union: the
 * importer reads files written by many app versions, so every property is
 * optional and unknown node types must be tolerated.
 */

/** The schema version this importer is written against. */
export const SUPPORTED_VERSION = '2.26'

export type Theme = Record<string, string>
export type Variant = Record<string, string>

/** A value that may still be a "$variable" reference in a raw document. */
export type Num = number | string
export type Bool = boolean | string

export type BlendMode =
  | 'normal' | 'darken' | 'multiply' | 'linearBurn' | 'colorBurn' | 'light' | 'screen'
  | 'linearDodge' | 'colorDodge' | 'overlay' | 'softLight' | 'hardLight' | 'difference'
  | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity'

/** [a, b, c, d, tx, ty] — x' = a·x + c·y + tx, y' = b·x + d·y + ty */
export type AffineTransform = [number, number, number, number, number, number]

export interface ColorFill {
  type: 'color'
  enabled?: Bool
  blendMode?: BlendMode
  color: string
}

export interface GradientFill {
  type: 'gradient'
  enabled?: Bool
  blendMode?: BlendMode
  gradientType?: 'linear' | 'radial' | 'angular'
  opacity?: Num
  center?: { x?: number; y?: number }
  size?: { width?: Num; height?: Num }
  rotation?: Num
  colors?: { color: string; position: Num }[]
}

export interface ImageFill {
  type: 'image'
  enabled?: Bool
  blendMode?: BlendMode
  opacity?: Num
  url?: string
  /** 'tile' only appears in files from older app versions. */
  mode?: 'cover' | 'contain' | 'stretch' | 'tile'
  transform?: AffineTransform
}

export interface ShaderFill {
  type: 'shader'
  enabled?: Bool
  url: string
}

export interface MeshGradientFill {
  type: 'mesh_gradient'
  enabled?: Bool
  blendMode?: BlendMode
  opacity?: Num
  colors?: string[]
}

export type FillObject = ColorFill | GradientFill | ImageFill | ShaderFill | MeshGradientFill
export type Fill = string | FillObject
export type Fills = Fill | Fill[]

export interface Effect {
  type: 'blur' | 'background_blur' | 'shadow' | 'shader'
  enabled?: Bool
  radius?: Num
  shadowType?: 'inner' | 'outer'
  offset?: { x: Num; y: Num }
  blur?: Num
  /** Not in the current schema; written by older app versions. */
  spread?: Num
  color?: string
  blendMode?: BlendMode
}

export type SideWidths = { top?: Num; right?: Num; bottom?: Num; left?: Num }

export type NodeType =
  | 'frame' | 'variants' | 'group' | 'rectangle' | 'ellipse' | 'line' | 'path' | 'polygon'
  | 'text' | 'note' | 'icon' | 'script' | 'browser' | 'ref'

export interface PenNode {
  id: string
  /** One of NodeType; kept as string so unknown types survive parsing. */
  type: string
  name?: string
  x?: number
  y?: number
  width?: Num
  height?: Num
  theme?: Theme
  enabled?: Bool
  opacity?: Num
  rotation?: Num
  flipX?: Bool
  flipY?: Bool
  layoutPosition?: 'auto' | 'absolute'
  reusable?: boolean | Variant | Record<string, string[]>

  // Graphics
  fill?: Fills
  stroke?: Fills
  strokeWidth?: Num | SideWidths
  strokeAlignment?: 'inner' | 'center' | 'outer'
  strokeLinecap?: 'butt' | 'round' | 'square'
  strokeLinejoin?: 'miter' | 'bevel' | 'round'
  strokeDash?: number[]
  effect?: Effect | Effect[]
  cornerRadius?: Num | Num[]

  // Container
  children?: PenNode[]
  clip?: Bool
  layout?: 'none' | 'vertical' | 'horizontal'
  gap?: Num
  padding?: Num | Num[]
  justifyContent?: 'start' | 'center' | 'end' | 'space_between' | 'space_around'
  alignItems?: 'start' | 'center' | 'end'
  slot?: false | string[]

  // Ellipse
  innerRadius?: Num
  startAngle?: Num
  sweepAngle?: Num

  // Path / polygon
  geometry?: string
  fillRule?: 'nonzero' | 'evenodd'
  viewBox?: [number, number, number, number]
  polygonCount?: Num

  // Text / note
  content?: string
  fontFamily?: string
  fontSize?: Num
  fontWeight?: string | number
  fontStyle?: string
  letterSpacing?: Num
  lineHeight?: Num
  textAlign?: 'left' | 'center' | 'right' | 'justify'
  textAlignVertical?: 'top' | 'middle' | 'bottom'
  textGrowth?: 'auto' | 'fixed-width' | 'fixed-width-height'
  underline?: Bool
  strikethrough?: Bool
  href?: string
  color?: string

  // Icon
  library?: string
  icon?: string
  weight?: Num

  // Script / browser
  scriptUri?: string
  url?: string

  // Ref
  ref?: string
  variant?: Variant
  descendants?: Record<string, Partial<PenNode>>
}

export interface PenPage {
  type: 'page'
  id: string
  name?: string
  children?: PenNode[]
}

export interface ThemedValue {
  value: unknown
  theme?: Theme
}

export interface PenVariable {
  type: 'boolean' | 'color' | 'number' | 'string'
  value: unknown | ThemedValue[]
}

export interface PenDocument {
  version?: string
  themes?: Record<string, string[]>
  imports?: Record<string, string>
  variables?: Record<string, PenVariable>
  children: PenPage[]
}
