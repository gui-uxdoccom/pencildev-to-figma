import React, { useCallback, useRef, useState } from 'react'
import { filesFromDrop } from '../lib/files'
import { LoadedFile, loadPenFile } from '../lib/penFile'

interface Props {
  onLoaded: (file: LoadedFile) => void
}

export function ConnectScreen({ onLoaded }: Props) {
  const [dragging, setDragging] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Set when a dropped folder holds several .pen files and the user has to choose one. */
  const [choice, setChoice] = useState<{ penFiles: File[]; all: File[] } | null>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const open = useCallback(async (penFile: File, all: File[]) => {
    setLoading(true)
    setError(null)
    setChoice(null)
    try {
      onLoaded(await loadPenFile(penFile, all))
    } catch (err) {
      const detail = err instanceof SyntaxError ? 'it is not valid JSON' : err instanceof Error ? err.message : String(err)
      setError(`Could not read ${penFile.name}: ${detail}`)
      setLoading(false)
    }
  }, [onLoaded])

  const receive = useCallback(async (files: File[]) => {
    const penFiles = files.filter(f => f.name.toLowerCase().endsWith('.pen'))
    if (penFiles.length === 0) setError('No .pen file found. Drop a .pen file, or the folder that contains it.')
    else if (penFiles.length === 1) await open(penFiles[0], files)
    else setChoice({ penFiles, all: files })
  }, [open])

  const onDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    setError(null)
    setLoading(true)
    try {
      await receive(await filesFromDrop(e.dataTransfer))
    } catch {
      setError('Could not read the dropped files.')
    }
    setLoading(false)
  }, [receive])

  const onPicked = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = '' // so picking the same file again still fires a change
    if (files.length > 0) void receive(files)
  }, [receive])

  if (choice) {
    return (
      <div className="screen connect-screen">
        <h1 className="title">Several .pen files found</h1>
        <p className="subtitle">Choose the one to import:</p>
        <div className="pen-choice-list">
          {choice.penFiles.map(file => (
            <button key={file.name + file.size} className="pen-choice-item" onClick={() => open(file, choice.all)}>
              <span className="pen-choice-icon">&#x1F4C4;</span>
              <span className="pen-choice-name">{file.name}</span>
            </button>
          ))}
        </div>
        <button className="btn btn--secondary" onClick={() => setChoice(null)}>Back</button>
      </div>
    )
  }

  return (
    <div className="screen connect-screen">
      <div className="logo-row">
        <div className="logo-badge pencil-badge">P</div>
        <div className="logo-arrow">&rarr;</div>
        <div className="logo-badge figma-badge">F</div>
      </div>

      <h1 className="title">Pencil to Figma</h1>
      <p className="subtitle">Import a pen.dev design into Figma as editable layers.</p>

      <div
        className={`drop-zone ${dragging ? 'drop-zone--active' : ''} ${loading ? 'drop-zone--loading' : ''}`}
        onDragOver={e => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <div className="drop-zone__icon">{loading ? '⏳' : '📂'}</div>
        <div className="drop-zone__text">
          {loading ? 'Reading files…' : dragging ? 'Drop to load' : 'Drop a .pen file or its folder'}
        </div>
        {!loading && !dragging && (
          <div className="drop-zone__hint">Drop the folder to include local images</div>
        )}
      </div>

      <div className="browse-buttons">
        <button className="btn btn--primary" disabled={loading} onClick={() => folderInput.current?.click()}>
          Choose folder
        </button>
        <button className="btn btn--secondary" disabled={loading} onClick={() => fileInput.current?.click()}>
          Choose .pen file only
        </button>
      </div>

      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        onChange={onPicked}
        {...({ webkitdirectory: '' } as object)}
      />
      <input ref={fileInput} type="file" accept=".pen" hidden onChange={onPicked} />

      {error && <div className="error-banner">{error}</div>}

      <div className="footnote">Files are read on your computer and never uploaded.</div>
    </div>
  )
}
