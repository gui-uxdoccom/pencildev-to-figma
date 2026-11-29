import { PluginMessage, UIMessage } from '../../shared/messages'
import { runFontScan, runImport } from './importer'

figma.showUI(__html__, { width: 420, height: 560, title: 'Pencil to Figma' })

const send = (message: PluginMessage) => figma.ui.postMessage(message)
const describe = (err: unknown) => (err instanceof Error ? err.message : String(err))

figma.ui.onmessage = async (message: UIMessage) => {
  try {
    if (message.type === 'CLOSE') {
      figma.closePlugin()
    } else if (message.type === 'SCAN_FONTS') {
      send({ type: 'FONT_SCAN_RESULT', entries: await runFontScan(message.document, message.selectedIds) })
    } else if (message.type === 'IMPORT') {
      send(await runImport(message, send))
    }
  } catch (err) {
    console.error('[pencil-to-figma]', err)
    figma.notify(`Pencil to Figma: ${describe(err)}`, { error: true })
    send({ type: 'ERROR', message: describe(err) })
  }
}
