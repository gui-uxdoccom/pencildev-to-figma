import React, { useMemo, useState } from 'react'
import { SUPPORTED_VERSION } from '../../../shared/pen'
import { Screen } from '../../core/assets'
import { LoadedFile } from '../lib/penFile'

interface Props {
  file: LoadedFile
  onImport: (selectedIds: string[]) => void
  onBack: () => void
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function PickerScreen({ file, onImport, onBack }: Props) {
  const { screens, localImages } = file
  const [selected, setSelected] = useState(() => new Set(screens.map(s => s.id)))

  const groups = useMemo(() => {
    const byPage = new Map<string, { name: string; screens: Screen[] }>()
    for (const screen of screens) {
      const group = byPage.get(screen.pageId) ?? { name: screen.pageName, screens: [] }
      group.screens.push(screen)
      byPage.set(screen.pageId, group)
    }
    return [...byPage.values()]
  }, [screens])

  const toggle = (id: string) => setSelected(prev => {
    const next = new Set(prev)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const allSelected = selected.size === screens.length
  const missingImages = localImages.total - localImages.found

  return (
    <div className="screen picker-screen">
      <div className="picker-header">
        <button className="back-btn" onClick={onBack} title="Go back" aria-label="Go back">←</button>
        <div className="picker-header-info">
          <div className="picker-filename">{file.name}</div>
          <div className="picker-count">
            {plural(screens.length, 'object')}
            {file.version && ` · format ${file.version}`}
          </div>
        </div>
      </div>

      {file.versionStatus === 'newer' && (
        <div className="version-warning-banner">
          This file uses format {file.version}, which is newer than the {SUPPORTED_VERSION} this plugin knows.
          Newer features may not import correctly.
        </div>
      )}
      {missingImages > 0 && (
        <div className="version-warning-banner">
          {missingImages} of {plural(localImages.total, 'local image')} not found.
          {localImages.found === 0 && ' Go back and drop the whole folder, not just the .pen file, to include them.'}
        </div>
      )}

      <div className="select-all-row">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={() => setSelected(allSelected ? new Set() : new Set(screens.map(s => s.id)))}
            ref={el => { if (el) el.indeterminate = !allSelected && selected.size > 0 }}
          />
          <span>{allSelected ? 'Deselect all' : 'Select all'}</span>
        </label>
        <span className="selected-count">{selected.size} selected</span>
      </div>

      <div className="screen-list">
        {screens.length === 0 && <div className="empty-list">This file has no objects on its canvas.</div>}
        {groups.map((group, i) => (
          <React.Fragment key={i}>
            {groups.length > 1 && <div className="screen-group">{group.name}</div>}
            {group.screens.map(screen => (
              <label key={screen.id} className={`screen-item ${selected.has(screen.id) ? 'screen-item--checked' : ''}`}>
                <input type="checkbox" checked={selected.has(screen.id)} onChange={() => toggle(screen.id)} />
                <div className="screen-item__preview"><Thumbnail screen={screen} /></div>
                <div className="screen-item__info">
                  <div className="screen-item__name">
                    {screen.name}
                    {screen.isComponent && <span className="screen-item__tag">Component</span>}
                  </div>
                  <div className="screen-item__size">
                    {screen.width > 0 && screen.height > 0
                      ? `${Math.round(screen.width)} × ${Math.round(screen.height)}`
                      : screen.type}
                  </div>
                </div>
              </label>
            ))}
          </React.Fragment>
        ))}
      </div>

      <div className="picker-footer">
        <button className="btn btn--primary" disabled={selected.size === 0} onClick={() => onImport([...selected])}>
          {selected.size > 0 ? `Import ${plural(selected.size, 'object')}` : 'Select something to import'}
        </button>
      </div>
    </div>
  )
}

/** A tiny abstract preview: the object's fill with its solid-coloured sections stacked inside. */
function Thumbnail({ screen }: { screen: Screen }) {
  const { width, height, color, stripes } = screen
  if (width <= 0 || height <= 0 || (!color && stripes.length === 0)) {
    return (
      <svg viewBox="0 0 28 28" className="screen-thumb screen-thumb--empty">
        <rect width="28" height="28" rx="3" fill="var(--surface2)" />
      </svg>
    )
  }
  const BOX = 36
  const w = Math.max(4, Math.round(width >= height ? BOX : (BOX * width) / height))
  const h = Math.max(4, Math.round(width >= height ? (BOX * height) / width : BOX))
  let y = 0
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="screen-thumb" style={{ width: w, height: h }}>
      <rect width={w} height={h} rx="2" fill={color ?? 'var(--surface2)'} />
      {stripes.map((stripe, i) => {
        const top = y
        y += stripe.ratio * h
        return <rect key={i} x={0} y={top} width={w} height={stripe.ratio * h} fill={stripe.color} />
      })}
    </svg>
  )
}
