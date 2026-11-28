import { browser } from "#imports"

export { APP_NAME } from "@read-frog/definitions"
const manifest = browser.runtime.getManifest()
export const EXTENSION_VERSION = manifest.version

/** The address the popup and the options page both send users to. */
export const SUPPORT_EMAIL = "support@readfrog.app"
