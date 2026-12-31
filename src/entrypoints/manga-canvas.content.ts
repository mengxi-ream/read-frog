import { defineContentScript } from "#imports"
import { installMangaCanvasRecorder } from "@/utils/manga/canvas-recorder"

// Notes how the reader of a manga site that draws its pages on a canvas draws them, for manga
// translation (utils/manga/canvas-recorder.ts). In the page's world, on those sites only. The
// background registers it for the canvas sites while the server lets the account use manga
// translation and simple mode has it on (background/manga/canvas-recorder.ts), so no one else's
// pages get it. It runs before the site's own scripts, except on a page from before that, which
// gets it late.
export default defineContentScript({
  // Not where it runs, which the background gives: the build adds a runtime script's matches to
  // the manifest's host permissions, and the extension has every site's already.
  matches: ["*://*/*"],
  world: "MAIN",
  runAt: "document_start",
  registration: "runtime",
  main() {
    installMangaCanvasRecorder()
  },
})
