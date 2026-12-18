import type { Browser } from "#imports"
import { MAIMEMO_API_BASE } from "./client"

/**
 * Maimemo's open API refuses a request whose Origin isn't the website Read
 * Frog's app is registered with (403 `common_permission_denied`, "request
 * origin not match to application homepage_url", 2026-12-18). The
 * background's requests carry the extension's own, `chrome-extension://…` or
 * `moz-extension://…`, and without the header they pass. This rule removes it
 * from this extension's requests to the API, and no one else's.
 *
 * Safari doesn't apply such rules to an extension's own requests (WebKit bug
 * 253696), so its build doesn't ask for the permission.
 */
export const MAIMEMO_ORIGIN_RULE_ID = 1

export function maimemoOriginRule(extensionHost: string): Browser.declarativeNetRequest.Rule {
  return {
    id: MAIMEMO_ORIGIN_RULE_ID,
    action: {
      type: "modifyHeaders",
      requestHeaders: [{ header: "origin", operation: "remove" }],
    },
    condition: {
      urlFilter: `|${MAIMEMO_API_BASE}/`,
      initiatorDomains: [extensionHost],
      resourceTypes: ["xmlhttprequest"],
    },
  }
}
