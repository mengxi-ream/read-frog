// Paths and settings that the banner scripts share. See README.md in this folder.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(HERE, "../..")

// Captures, the built banner pages and the cloze bundle. Ignored by git.
export const WORK = path.join(HERE, ".output")

// The production build of the extension (`pnpm build`).
export const EXT = path.resolve(REPO, process.env.BANNER_EXTENSION_DIR || ".output/chrome-mv3")

// The monorepo supplies the website strings, the website CSS and the card renderer.
// Same variable and default as `pnpm dev:local`.
export const MONOREPO = path.resolve(REPO, process.env.WXT_MONOREPO_PATH || "../read-frog-monorepo")
export const WWW = path.join(MONOREPO, "apps/www")

// The README images: assets/readme/<locale>/<id>.webp
export const ASSETS_OUT = path.join(REPO, "assets/readme")

export const MOCK_LLM_PORT = Number(process.env.MOCK_LLM_PORT || 8788)

// Chrome for Testing: branded Chrome no longer loads unpacked extensions from the command line.
export function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const root = path.join(os.homedir(), ".cache/puppeteer/chrome")
  const version = (dir) => dir.split("-").at(-1).split(".").map(Number)
  const newestFirst = (a, b) => {
    const va = version(a)
    const vb = version(b)
    for (let i = 0; i < Math.max(va.length, vb.length); i++)
      if ((vb[i] || 0) !== (va[i] || 0)) return (vb[i] || 0) - (va[i] || 0)
    return 0
  }
  const binaries = [
    "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
    "chrome-linux64/chrome",
    "chrome-win64/chrome.exe",
  ]
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).toSorted(newestFirst) : []
  for (const dir of dirs) {
    for (const bin of binaries) {
      const p = path.join(root, dir, bin)
      if (fs.existsSync(p)) return p
    }
  }
  throw new Error(
    "Chrome for Testing not found. Install it with `npx @puppeteer/browsers install chrome@stable --path ~/.cache/puppeteer`, or set CHROME_PATH.",
  )
}

export function requireFile(p, hint) {
  if (!fs.existsSync(p)) throw new Error(`Missing ${p}\n${hint}`)
  return p
}
