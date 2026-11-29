import { ImageMap } from '../../shared/messages'

// The sandbox has atob but the ES2017 lib typings don't declare it.
declare function atob(data: string): string

/** figma.createImage only accepts PNG, JPEG and GIF data. */
function isSupportedFormat(b: Uint8Array): boolean {
  if (b.length < 4) return false
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
  const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
  const gif = b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46
  return png || jpeg || gif
}

function decodeDataUri(dataUri: string): Uint8Array {
  const binary = atob(dataUri.replace(/^data:[^,]*,/, ''))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Creates Figma images from the data the UI fetched, once per URL. */
export class ImageStore {
  private cache = new Map<string, Image | null>()

  constructor(private data: ImageMap, private warn: (message: string) => void) {}

  get(url: string): Image | null {
    if (this.cache.has(url)) return this.cache.get(url) ?? null
    const image = this.create(url)
    this.cache.set(url, image)
    return image
  }

  private create(url: string): Image | null {
    const label = url.startsWith('data:') ? 'An embedded image' : `Image "${url}"`
    const dataUri = this.data[url]
    if (!dataUri) {
      this.warn(`${label} could not be loaded; a grey placeholder was used.`)
      return null
    }
    try {
      const bytes = decodeDataUri(dataUri)
      if (!isSupportedFormat(bytes)) {
        this.warn(`${label} is not a PNG, JPEG or GIF; a grey placeholder was used.`)
        return null
      }
      return figma.createImage(bytes)
    } catch (err) {
      this.warn(`${label} was rejected by Figma (${err instanceof Error ? err.message : err}).`)
      return null
    }
  }
}
