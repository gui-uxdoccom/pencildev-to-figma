import React, { useCallback, useEffect, useReducer } from 'react'
import { DoneMessage, FontMappings, FontScanEntry, PluginMessage, ProgressMessage, UIMessage } from '../../shared/messages'
import { collectAssets } from '../core/assets'
import { loadIcons, loadImages } from './lib/assets'
import { LoadedFile, selectedRoots } from './lib/penFile'
import { ConnectScreen } from './screens/ConnectScreen'
import { FontMapScreen } from './screens/FontMapScreen'
import { PickerScreen } from './screens/PickerScreen'
import { ProgressScreen } from './screens/ProgressScreen'
import { ResultScreen } from './screens/ResultScreen'

type State =
  | { phase: 'connect' }
  | { phase: 'pick'; file: LoadedFile }
  | { phase: 'fontcheck'; file: LoadedFile; selectedIds: string[] }
  | { phase: 'fontmap'; file: LoadedFile; selectedIds: string[]; entries: FontScanEntry[] }
  | { phase: 'importing'; file: LoadedFile; progress: ProgressMessage | null }
  | { phase: 'done'; result: DoneMessage }
  | { phase: 'error'; message: string }

type Action =
  | { type: 'LOADED'; file: LoadedFile }
  | { type: 'PICKED'; selectedIds: string[] }
  | { type: 'BACK' }
  | { type: 'IMPORTING' }
  | { type: 'RESET' }
  | PluginMessage

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'LOADED':
      return { phase: 'pick', file: action.file }
    case 'PICKED':
      return state.phase === 'pick' ? { phase: 'fontcheck', file: state.file, selectedIds: action.selectedIds } : state
    case 'FONT_SCAN_RESULT':
      return state.phase === 'fontcheck' ? { ...state, phase: 'fontmap', entries: action.entries } : state
    case 'BACK':
      return 'file' in state && state.phase !== 'pick' ? { phase: 'pick', file: state.file } : { phase: 'connect' }
    case 'IMPORTING':
      return 'file' in state ? { phase: 'importing', file: state.file, progress: null } : state
    case 'PROGRESS':
      return state.phase === 'importing' ? { ...state, progress: action } : state
    case 'DONE':
      return { phase: 'done', result: action }
    case 'ERROR':
      return { phase: 'error', message: action.message }
    case 'RESET':
      return { phase: 'connect' }
  }
}

const post = (message: UIMessage) => parent.postMessage({ pluginMessage: message }, '*')

export function App() {
  const [state, dispatch] = useReducer(reducer, { phase: 'connect' } as State)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = event.data?.pluginMessage as PluginMessage | undefined
      if (message) dispatch(message)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const pick = useCallback((file: LoadedFile, selectedIds: string[]) => {
    dispatch({ type: 'PICKED', selectedIds })
    post({ type: 'SCAN_FONTS', document: file.document, selectedIds })
  }, [])

  const runImport = useCallback(async (file: LoadedFile, selectedIds: string[], fontMappings: FontMappings) => {
    dispatch({ type: 'IMPORTING' })
    try {
      const assets = collectAssets(selectedRoots(file, selectedIds))
      const total = assets.images.length + assets.icons.length
      let done = 0
      const progress = () => dispatch({
        type: 'PROGRESS', phase: 'assets', step: `Fetching images and icons`, current: ++done, total,
      })
      const [images, icons] = await Promise.all([
        loadImages(assets.images, file.local, progress),
        loadIcons(assets.icons, progress),
      ])
      post({ type: 'IMPORT', fileName: file.name, document: file.document, selectedIds, images, icons, fontMappings })
    } catch (err) {
      dispatch({ type: 'ERROR', message: err instanceof Error ? err.message : String(err) })
    }
  }, [])

  switch (state.phase) {
    case 'connect':
      return <ConnectScreen onLoaded={file => dispatch({ type: 'LOADED', file })} />
    case 'pick':
      return (
        <PickerScreen
          file={state.file}
          onImport={ids => pick(state.file, ids)}
          onBack={() => dispatch({ type: 'BACK' })}
        />
      )
    case 'fontcheck':
      return (
        <div className="screen progress-screen">
          <div className="progress-icon">&#x27F3;</div>
          <div className="progress-title">Checking fonts…</div>
          <div className="progress-step">Comparing the design's fonts with the ones in Figma</div>
        </div>
      )
    case 'fontmap':
      return (
        <FontMapScreen
          entries={state.entries}
          onContinue={mappings => runImport(state.file, state.selectedIds, mappings)}
          onBack={() => dispatch({ type: 'BACK' })}
        />
      )
    case 'importing':
      return <ProgressScreen progress={state.progress} />
    case 'done':
      return (
        <ResultScreen
          result={state.result}
          onImportAnother={() => dispatch({ type: 'RESET' })}
          onDone={() => post({ type: 'CLOSE' })}
        />
      )
    case 'error':
      return (
        <div className="screen error-screen">
          <div className="error-icon">&#x2715;</div>
          <h2 className="error-title">Import failed</h2>
          <p className="error-message">{state.message}</p>
          <button className="btn btn--primary" onClick={() => dispatch({ type: 'RESET' })}>
            Try again
          </button>
        </div>
      )
  }
}
