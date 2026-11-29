/**
 * Fetches what the sandbox cannot: images and icon SVGs. The plugin sandbox
 * has no network or DOM access, so this runs in the UI iframe and the results
 * are handed over as data URIs / SVG source.
 */

import { IconMap, ImageMap } from '../../../shared/messages'
import { IconRequest, iconKey } from '../../core/assets'
import { LocalFiles, isLocalRef, readDataUri } from './files'

type Progress = (done: number, total: number) => void

// ── Images ───────────────────────────────────────────────────────────────────

/** Figma only accepts PNG, JPEG and GIF; everything else is redrawn as PNG. */
const needsConversion = (mime: string) => !/^image\/(png|jpe?g|gif)$/i.test(mime)

function rasterise(blob: Blob): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth || 300
      canvas.height = img.naturalHeight || 150
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      canvas.toBlob(png => (png ? resolve(png) : reject(new Error('Could not encode image'))), 'image/png')
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not decode image'))
    }
    img.src = url
  })
}

async function toDataUri(blob: Blob): Promise<string> {
  return readDataUri(needsConversion(blob.type) ? await rasterise(blob) : blob)
}

async function loadImage(url: string, local: LocalFiles): Promise<string | null> {
  try {
    if (isLocalRef(url)) {
      const file = local.find(url)
      if (!file) return null
      // Dropped files can lack a MIME type; SVG is the one format that needs it to decode.
      const blob = file.type ? file : new Blob([file], { type: /\.svg$/i.test(file.name) ? 'image/svg+xml' : 'image/png' })
      return await toDataUri(blob)
    }
    const response = await fetch(url)
    if (!response.ok) return null
    const blob = await response.blob()
    if (blob.type.startsWith('text/html')) return null // an error page, not an image
    return await toDataUri(blob)
  } catch {
    return null
  }
}

/** Loads every image it can; missing ones are reported by the sandbox when it needs them. */
export async function loadImages(urls: string[], local: LocalFiles, onProgress: Progress): Promise<ImageMap> {
  const images: ImageMap = {}
  let done = 0
  await Promise.all(urls.map(async url => {
    const data = await loadImage(url, local)
    if (data) images[url] = data
    onProgress(++done, urls.length)
  }))
  return images
}

// ── Icons ────────────────────────────────────────────────────────────────────

const CDN = 'https://cdn.jsdelivr.net/npm'

/** Where each icon library publishes its SVG files. Null for unknown libraries or unsafe names. */
export function iconUrl({ library, icon, weight }: IconRequest): string | null {
  if (!/^[a-z0-9_-]+$/i.test(icon)) return null
  const lib = library.toLowerCase()
  if (lib === 'lucide') return `${CDN}/lucide-static@latest/icons/${icon}.svg`
  if (lib === 'feather') return `${CDN}/feather-icons@4/dist/icons/${icon}.svg`
  if (lib === 'phosphor') return `${CDN}/@phosphor-icons/core@2/assets/regular/${icon}.svg`
  const material = lib.match(/^material symbols (outlined|rounded|sharp)$/)
  if (material) return `${CDN}/@material-symbols/svg-${weight}@latest/${material[1]}/${icon}.svg`
  return null
}

export async function loadIcons(requests: IconRequest[], onProgress: Progress): Promise<IconMap> {
  const icons: IconMap = {}
  let done = 0
  await Promise.all(requests.map(async request => {
    const url = iconUrl(request)
    try {
      const response = url ? await fetch(url) : null
      const svg = response?.ok ? await response.text() : ''
      if (svg.includes('<svg')) icons[iconKey(request)] = svg
    } catch {
      // Reported by the sandbox, which leaves an empty frame in the icon's place.
    }
    onProgress(++done, requests.length)
  }))
  return icons
}
