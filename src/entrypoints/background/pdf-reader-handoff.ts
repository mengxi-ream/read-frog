import type PdfReaderHandoff from "@/utils/db/dexie/tables/pdf-reader-handoff"
import type { PdfReadFailure } from "@/utils/pdf-reader-handoff/read-pdf"
import { PDF_READER_HANDOFF_MAX_BYTES } from "@read-frog/definitions"
import { browser } from "#imports"
import { base64ToBytes, bytesToBase64 } from "@/utils/base64"
import { db } from "@/utils/db/dexie/db"
import { createLogger } from "@/utils/logging/logger"
import { onMessage } from "@/utils/message"
import {
  PDF_READER_HANDOFF_CHUNK_BYTES,
  readPdfForHandoff,
} from "@/utils/pdf-reader-handoff/read-pdf"
import { getPdfHandoffMaxBytes } from "@/utils/pdf-reader-handoff/viewer-button"

const log = createLogger("background/pdf-reader-handoff")

/** How long a PDF waits for the reader to collect it. */
export const PDF_READER_HANDOFF_TTL_MS = 10 * 60 * 1000

const EXPIRY_ALARM = "pdf-reader-handoff-expiry"

type HandoffRecord = Pick<
  PdfReaderHandoff,
  "id" | "tabId" | "fileName" | "size" | "data" | "createdAt" | "claimed"
>

/** Where handed-off PDFs wait. IndexedDB in the extension, so a service worker restart keeps them. */
export interface HandoffRecords {
  get: (id: string) => Promise<HandoffRecord | undefined>
  put: (record: HandoffRecord) => Promise<unknown>
  markClaimed: (id: string) => Promise<unknown>
  delete: (id: string) => Promise<unknown>
  deleteCreatedBefore: (time: number) => Promise<unknown>
}

const dexieHandoffRecords: HandoffRecords = {
  get: (id) => db.pdfReaderHandoff.get(id),
  put: (record) => db.pdfReaderHandoff.put(record),
  markClaimed: (id) => db.pdfReaderHandoff.update(id, { claimed: true }),
  delete: (id) => db.pdfReaderHandoff.delete(id),
  deleteCreatedBefore: (time) => db.pdfReaderHandoff.where("createdAt").below(time).delete(),
}

interface Upload {
  tabId: number
  fileName: string
  size: number
  parts: Uint8Array<ArrayBuffer>[]
  received: number
  startedAt: number
}

/**
 * PDFs handed from the browser's own PDF viewer to the website's reader or
 * PDF translation. The viewer's tab sends the bytes in chunks; once complete they wait in IndexedDB
 * under a random id. Only that same tab can collect them, only once, and only
 * within PDF_READER_HANDOFF_TTL_MS; collecting the last chunk deletes them.
 */
export function createPdfReaderHandoffStore({
  records = dexieHandoffRecords,
  now = Date.now,
  randomId = () => crypto.randomUUID(),
  maxBytes = PDF_READER_HANDOFF_MAX_BYTES,
  onSaved = (_createdAt: number) => {},
}: {
  records?: HandoffRecords
  now?: () => number
  randomId?: () => string
  maxBytes?: number
  /** Called after a PDF is stored, to make sure it is forgotten once it expires. */
  onSaved?: (createdAt: number) => void
} = {}) {
  // Uploads still coming in. A service worker restart loses them, which fails
  // that click; the tab says so and links a page to pick the PDF by hand.
  const uploads = new Map<string, Upload>()
  // Claimed in this worker's lifetime, so two requests racing between the read
  // and the write below can't both collect it. The stored flag covers restarts.
  const claiming = new Set<string>()

  const isExpired = (createdAt: number) => now() - createdAt > PDF_READER_HANDOFF_TTL_MS

  async function prune() {
    for (const [id, upload] of uploads) {
      if (isExpired(upload.startedAt)) uploads.delete(id)
    }
    await records.deleteCreatedBefore(now() - PDF_READER_HANDOFF_TTL_MS)
  }

  async function save(id: string, tabId: number, fileName: string, data: Blob) {
    await prune()
    const createdAt = now()
    await records.put({ id, tabId, fileName, size: data.size, data, createdAt, claimed: false })
    onSaved(createdAt)
  }

  function getUpload(id: string, tabId: number): Upload {
    const upload = uploads.get(id)
    if (!upload || upload.tabId !== tabId) throw new Error("No such PDF upload in this tab")
    return upload
  }

  return {
    prune,

    /** Starts an upload of `size` bytes and returns the id the reader will ask for. */
    begin(tabId: number, fileName: string, size: number): string {
      if (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes) {
        throw new Error(`PDF size out of range: ${size}`)
      }
      const id = randomId()
      uploads.set(id, { tabId, fileName, size, parts: [], received: 0, startedAt: now() })
      return id
    },

    append(id: string, tabId: number, bytes: Uint8Array<ArrayBuffer>) {
      const upload = getUpload(id, tabId)
      if (upload.received + bytes.byteLength > upload.size) {
        uploads.delete(id)
        throw new Error("PDF upload longer than announced")
      }
      upload.parts.push(bytes)
      upload.received += bytes.byteLength
    },

    async finish(id: string, tabId: number) {
      const upload = getUpload(id, tabId)
      uploads.delete(id)
      if (upload.received !== upload.size) throw new Error("PDF upload incomplete")
      await save(id, tabId, upload.fileName, new Blob(upload.parts, { type: "application/pdf" }))
    },

    /** Stores a PDF read in one piece, for local files the background reads itself. */
    async store(tabId: number, fileName: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> {
      const id = randomId()
      await save(id, tabId, fileName, new Blob([bytes], { type: "application/pdf" }))
      return id
    },

    /**
     * Gives the PDF to the reader in `tabId`: its name and size, after which its
     * chunks can be read. `null` when this tab has no such PDF, or it was already
     * collected, or it has expired.
     */
    async claim(id: string, tabId: number): Promise<{ fileName: string; size: number } | null> {
      const record = await records.get(id)
      if (
        !record ||
        record.tabId !== tabId ||
        record.claimed ||
        claiming.has(id) ||
        isExpired(record.createdAt)
      ) {
        return null
      }
      // No await between the check above and this, so of two racing claims one wins.
      claiming.add(id)
      await records.markClaimed(id)
      return { fileName: record.fileName, size: record.size }
    },

    /** A chunk of a claimed PDF. Reading the last one deletes it. */
    async read(id: string, tabId: number, offset: number): Promise<Uint8Array<ArrayBuffer>> {
      const record = await records.get(id)
      if (!record || record.tabId !== tabId || !record.claimed) {
        throw new Error("No such PDF handoff in this tab")
      }
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= record.size) {
        throw new Error(`PDF offset out of range: ${offset}`)
      }
      const end = Math.min(record.size, offset + PDF_READER_HANDOFF_CHUNK_BYTES)
      const bytes = new Uint8Array(await record.data.slice(offset, end).arrayBuffer())
      if (end === record.size) {
        await records.delete(id)
        claiming.delete(id)
      }
      return bytes
    },
  }
}

export type PdfReaderHandoffStore = ReturnType<typeof createPdfReaderHandoffStore>

function requireTabId(sender: { tab?: { id?: number } }): number {
  const tabId = sender.tab?.id
  if (tabId === undefined) throw new Error("PDF handoff messages come from tabs")
  return tabId
}

export function setupPdfReaderHandoff() {
  const store = createPdfReaderHandoffStore({
    onSaved: (createdAt) => {
      // One alarm, set for the newest PDF; every older one has expired by then too.
      void browser.alarms.create(EXPIRY_ALARM, {
        when: createdAt + PDF_READER_HANDOFF_TTL_MS + 1000,
      })
    },
  })

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === EXPIRY_ALARM) void store.prune()
  })
  // PDFs left from before a browser restart.
  void store.prune().catch((error) => log.warn("Failed to clear expired PDF handoffs", { error }))

  onMessage("beginPdfReaderHandoff", ({ data, sender }) => ({
    handoffId: store.begin(requireTabId(sender), data.fileName, data.size),
  }))

  onMessage("appendPdfReaderHandoff", ({ data, sender }) => {
    store.append(data.handoffId, requireTabId(sender), base64ToBytes(data.base64))
  })

  onMessage("finishPdfReaderHandoff", async ({ data, sender }) => {
    await store.finish(data.handoffId, requireTabId(sender))
  })

  // A local file: a content script can't fetch file:// URLs, but the background
  // can when the user allowed access to file URLs, which a content script on a
  // file:// page already needs to run at all. It reads only the file its tab
  // shows, never a URL it is handed, and no more than the target takes.
  onMessage(
    "handOffLocalPdf",
    async ({
      data,
      sender,
    }): Promise<{ ok: true; handoffId: string } | { ok: false; reason: PdfReadFailure }> => {
      const tabId = requireTabId(sender)
      const url = sender.frameId === 0 ? sender.url : undefined
      if (!url?.startsWith("file:")) return { ok: false, reason: "failed" }

      const result = await readPdfForHandoff(url, {
        maxBytes: getPdfHandoffMaxBytes(data?.target),
      })
      if (!result.ok) {
        log.info("Local PDF not handed off", { reason: result.reason })
        return result
      }
      return { ok: true, handoffId: await store.store(tabId, result.fileName, result.bytes) }
    },
  )

  onMessage("claimPdfReaderHandoff", async ({ data, sender }) => {
    const claimed = await store.claim(data.handoffId, requireTabId(sender))
    return claimed ? { ok: true as const, ...claimed } : { ok: false as const }
  })

  onMessage("readPdfReaderHandoff", async ({ data, sender }) => ({
    base64: bytesToBase64(await store.read(data.handoffId, requireTabId(sender), data.offset)),
  }))
}
