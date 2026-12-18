import { Entity } from "dexie"

/**
 * A PDF on its way from the browser's own PDF viewer to the website's reader or
 * PDF translation (entrypoints/background/pdf-reader-handoff.ts). Kept for
 * minutes, never past its first delivery.
 */
export default class PdfReaderHandoff extends Entity {
  /** Random, from crypto.randomUUID(); the reader's URL carries it in the fragment. */
  id!: string
  /** The tab that clicked the button: the only one the PDF is given to. */
  tabId!: number
  fileName!: string
  size!: number
  data!: Blob
  /** Epoch milliseconds. */
  createdAt!: number
  /** Set once the reader has asked for it, so a second ask finds nothing. */
  claimed!: boolean
}
