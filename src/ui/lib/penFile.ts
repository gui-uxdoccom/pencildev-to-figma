import { Screen, collectAssets, listScreens } from '../../core/assets'
import { VersionStatus, normalizeDocument, parsePenText, versionStatus } from '../../core/normalize'
import { RNode, RPage, Resolver } from '../../core/resolve'
import { LocalFiles, isLocalRef, readText } from './files'

/** A parsed .pen file and what the UI needs to know about it. */
export interface LoadedFile {
  name: string
  /** The document as written; the sandbox normalises and resolves it again itself. */
  document: unknown
  version: string | undefined
  versionStatus: VersionStatus
  screens: Screen[]
  local: LocalFiles
  /** Relative image references in the document, and how many were found among the dropped files. */
  localImages: { total: number; found: number }
  pages: RPage[]
}

export async function loadPenFile(penFile: File, allFiles: File[]): Promise<LoadedFile> {
  const document = parsePenText(await readText(penFile))
  const pages = new Resolver(normalizeDocument(document)).pages()
  const local = new LocalFiles(penFile, allFiles)

  const roots = ([] as RNode[]).concat(...pages.map(p => p.children))
  const localRefs = collectAssets(roots).images.filter(isLocalRef)
  const version = (document as { version?: unknown }).version

  return {
    name: penFile.name,
    document,
    version: typeof version === 'string' ? version : undefined,
    versionStatus: versionStatus(version),
    screens: listScreens(pages),
    local,
    localImages: { total: localRefs.length, found: localRefs.filter(url => local.find(url)).length },
    pages,
  }
}

export function selectedRoots(file: LoadedFile, selectedIds: string[]): RNode[] {
  const wanted = new Set(selectedIds)
  return ([] as RNode[]).concat(...file.pages.map(p => p.children.filter(n => wanted.has(n.id))))
}
