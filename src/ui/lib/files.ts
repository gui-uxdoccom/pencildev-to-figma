/** Reading dropped / picked files in the UI iframe. */

export function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}

export function readDataUri(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

const pathOf = (file: File): string =>
  ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, '/')

const isRemote = (url: string) => /^(https?:|data:|blob:)/i.test(url)
export const isLocalRef = (url: string) => !isRemote(url)

/**
 * Finds the files a .pen document refers to with relative URLs
 * (e.g. "./images/hero.png"), among the files that were dropped with it.
 */
export class LocalFiles {
  private byPath = new Map<string, File>()
  private byName = new Map<string, File>()
  private baseDir: string

  constructor(penFile: File, files: File[]) {
    const penPath = pathOf(penFile)
    this.baseDir = penPath.includes('/') ? penPath.slice(0, penPath.lastIndexOf('/') + 1) : ''
    for (const file of files) {
      this.byPath.set(pathOf(file), file)
      this.byName.set(file.name, file)
    }
  }

  find(url: string): File | undefined {
    let relative = url
    try { relative = decodeURIComponent(url) } catch { /* keep as written */ }
    const parts: string[] = []
    for (const part of (this.baseDir + relative.replace(/^\.\//, '')).split('/')) {
      if (part === '..') parts.pop()
      else if (part && part !== '.') parts.push(part)
    }
    return this.byPath.get(parts.join('/')) ?? this.byName.get(relative.split('/').pop() ?? '')
  }
}

// ── Folder drops ─────────────────────────────────────────────────────────────

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject))
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = []
    // readEntries returns results in batches until it yields an empty one.
    const next = () => reader.readEntries(batch => {
      if (batch.length === 0) resolve(all)
      else { all.push(...batch); next() }
    }, reject)
    next()
  })
}

async function collect(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await entryFile(entry as FileSystemFileEntry)
    Object.defineProperty(file, 'webkitRelativePath', { value: entry.fullPath.replace(/^\//, '') })
    out.push(file)
  } else if (entry.isDirectory) {
    for (const child of await readEntries((entry as FileSystemDirectoryEntry).createReader())) {
      await collect(child, out)
    }
  }
}

/** All files in a drop, descending into dropped folders. */
export async function filesFromDrop(data: DataTransfer): Promise<File[]> {
  const files: File[] = []
  // Entries must be captured synchronously: the item list is emptied after the event.
  const entries: FileSystemEntry[] = []
  for (const item of Array.from(data.items ?? [])) {
    const entry = item.webkitGetAsEntry?.()
    if (entry) entries.push(entry)
    else {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  for (const entry of entries) await collect(entry, files)
  return files.length > 0 ? files : Array.from(data.files)
}
