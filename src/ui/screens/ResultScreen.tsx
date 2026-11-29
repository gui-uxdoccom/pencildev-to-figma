import React from 'react'
import { DoneMessage } from '../../../shared/messages'

interface Props {
  result: DoneMessage
  onImportAnother: () => void
  onDone: () => void
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function ResultScreen({ result, onImportAnother, onDone }: Props) {
  const { screensImported, componentsCreated, pageNames, fontWarnings, warnings } = result
  const where = pageNames.length === 1 ? `the "${pageNames[0]}" page` : plural(pageNames.length, 'page')

  return (
    <div className="screen result-screen">
      <div className="result-icon">✓</div>
      <h2 className="result-title">{plural(screensImported, 'object')} imported</h2>
      <p className="result-subtitle">
        Your design is on {where}
        {componentsCreated > 0 && `, with ${plural(componentsCreated, 'component')} on "⚙ Pencil Components"`}.
      </p>

      {(fontWarnings.length > 0 || warnings.length > 0) && (
        <div className="warnings-section">
          {fontWarnings.length > 0 && (
            <div className="warning-group">
              <div className="warning-group__title">Fonts replaced ({fontWarnings.length})</div>
              <div className="warning-list">
                {fontWarnings.map((w, i) => (
                  <div key={i} className="warning-item">
                    <span className="warning-original">{w.original.family} {w.original.style}</span>
                    <span className="warning-arrow">→</span>
                    <span className="warning-sub">{w.substituted.family} {w.substituted.style}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {warnings.length > 0 && (
            <div className="warning-group">
              <div className="warning-group__title">Worth checking ({warnings.length})</div>
              <div className="warning-list">
                {warnings.map((w, i) => <div key={i} className="warning-item warning-item--note">{w}</div>)}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="result-footer">
        <button className="btn btn--primary" onClick={onDone}>Done</button>
        <button className="btn btn--secondary result-footer__secondary" onClick={onImportAnother}>
          Import another file
        </button>
      </div>
    </div>
  )
}
