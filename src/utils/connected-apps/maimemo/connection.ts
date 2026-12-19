import type { MaimemoConnectionStatus } from "@read-frog/api-contract"
import { env } from "@/env"

// Maimemo is connected through Maimemo's open platform, once per Read Frog
// account: the reader approves Read Frog on Maimemo's own page, and the server
// keeps the tokens. The extension stores nothing about the connection. It
// reads the status (`maimemoConnection.status`), and the background asks the
// account for a short-lived access token when it needs one and keeps it in
// memory only, until a minute before it expires
// (entrypoints/background/connected-apps.ts).

/**
 * The scope saving needs: reading and writing the reader's notepads. A
 * connection made before a feature existed may lack the scope it needs, so
 * one without it counts as not connected.
 */
export const MAIMEMO_CONTENT_SCOPE = "open.memo.content"

/** Whether the account's Maimemo connection can save words. */
export function isMaimemoConnectionUsable(
  status: Pick<MaimemoConnectionStatus, "connected" | "scopes">,
): boolean {
  return status.connected && status.scopes.includes(MAIMEMO_CONTENT_SCOPE)
}

/**
 * The website page that starts connecting. It sends the browser on to
 * Maimemo's authorization page, after the log-in page for a reader who isn't
 * signed in, and Maimemo sends it back to a page that says how it went.
 */
export function getMaimemoConnectUrl(): string {
  return new URL("/oauth/maimemo/start", env.WXT_WEBSITE_URL).toString()
}
