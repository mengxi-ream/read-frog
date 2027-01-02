// Shared by the loader content script, the content runtime and the background,
// so it must stay free of imports: the loader is injected into every page.

/** The parts of the content runtime, each formerly its own content script. */
export const CONTENT_RUNTIME_PARTS = ["host", "selection", "side", "subtitles"] as const

export type ContentRuntimePart = (typeof CONTENT_RUNTIME_PARTS)[number]

/**
 * What the loader every page gets runs in a top frame. Subtitles have a loader
 * of their own, injected on video sites only (subtitles-loader.content.ts).
 */
export const PAGE_CONTENT_PARTS = [
  "host",
  "selection",
  "side",
] as const satisfies readonly ContentRuntimePart[]

/** The script the manifest injects into every page and the background into iframes. */
export const CONTENT_LOADER_SCRIPT_FILE = "/content-scripts/loader.js" as const

/** The shared ES module the loader imports; listed in web_accessible_resources. */
export const CONTENT_RUNTIME_MODULE_FILE = "/content-runtime.js" as const

// The background writes the parts an iframe needs here before it injects the
// loader. The manifest injects only the top frame, which runs the page parts.
export const CONTENT_RUNTIME_PARTS_WINDOW_KEY = "__READ_FROG_CONTENT_PARTS__" as const

/**
 * Set beside the parts when the background starts a frame's runtime for a selection already
 * made there: on the first selection in a same-origin iframe, the selection toolbar's trigger
 * asks for the runtime (activateSameOriginIframeSelectionRuntime). The side panel's forwarder
 * takes it, and sends that selection, which was made before it listened.
 */
export const STARTED_FOR_SELECTION_WINDOW_KEY = "__READ_FROG_STARTED_FOR_SELECTION__" as const

/**
 * Set in a phone's page while the side panel is open over it: the text that was selected as it
 * opened, which the page has selected no more, and "" once that text is gone from the page
 * (content-runtime/side/in-page-panel.ts). Chat reads it as the page's selection
 * (utils/chat/page-state.ts).
 */
export const PANEL_SELECTION_WINDOW_KEY = "__READ_FROG_PANEL_SELECTION__" as const

/**
 * The parts this loader should run, taken so a later loader in the frame does
 * not run them again. An iframe whose parts an earlier loader already took
 * gets none: falling back to the page parts would mount the top-frame-only side UI.
 *
 * Read from the content script's global, where the background's setter wrote
 * them. In Firefox that is the extension's sandbox, not `window`.
 */
export function takeRequestedParts(
  scriptGlobal: Record<string, unknown>,
  isTopFrame: boolean,
): readonly ContentRuntimePart[] {
  const requested = scriptGlobal[CONTENT_RUNTIME_PARTS_WINDOW_KEY]
  delete scriptGlobal[CONTENT_RUNTIME_PARTS_WINDOW_KEY]
  if (Array.isArray(requested)) return requested as ContentRuntimePart[]
  return isTopFrame ? PAGE_CONTENT_PARTS : []
}

export interface ContentRuntime {
  runContentParts: (parts: readonly ContentRuntimePart[]) => Promise<void>
}
