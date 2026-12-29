// Renders the top banner of the README files from hero/en.html and hero/zh.html. See README.md.
// Usage: node scripts/readme-banners/hero.mjs
//   assets/banner.webp, assets/banner-zh.webp  2x, for the READMEs
//   .output/hero/banner.png, banner-zh.png     the same at 2x without loss, to check the WebP against
//   .output/hero/social-preview-en.jpg, -zh    1x, the repository's social preview (uploaded by hand)
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { launch } from "puppeteer-core"
import { HERE, REPO, WORK, chromePath } from "./config.mjs"

const VERSIONS = [
  { html: "en.html", banner: "banner", preview: "social-preview-en.jpg" },
  { html: "zh.html", banner: "banner-zh", preview: "social-preview-zh.jpg" },
]
// Higher than the feature banners' 82, which smooths away most of the film grain; 94 keeps it.
const WEBP_QUALITY = 94
const JPEG_QUALITY = 96
const PREVIEW_LIMIT = 1024 * 1024 // GitHub's limit for a social preview image

const out = path.join(WORK, "hero")
fs.mkdirSync(out, { recursive: true })

const browser = await launch({
  executablePath: chromePath(),
  headless: true,
  // The design was made with these flags. Without the sRGB profile the colours shift. Without the
  // two frame flags, headless Chrome on macOS can stop drawing while the display sleeps. The last
  // two keep the keychain prompt away. Unlike render.mjs, no --font-render-hinting.
  args: [
    "--force-color-profile=srgb",
    "--disable-gpu-vsync",
    "--disable-frame-rate-limit",
    "--use-mock-keychain",
    "--password-store=basic",
  ],
})

// Each image is the only capture of a fresh page. At 2x, a second capture of the same page
// dithers the gradients a little differently from the first.
async function capture(html, scale, file, options = {}) {
  const page = await browser.newPage()
  try {
    await page.setViewport({ width: 1280, height: 640, deviceScaleFactor: scale })
    // Inter loads from Google Fonts, so this needs the network.
    await page.goto(pathToFileURL(path.join(HERE, "hero", html)).href, {
      waitUntil: "networkidle0",
    })
    const missing = await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].map((img) => img.decode().catch(() => {})))
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return [
        ...[...document.fonts].filter((font) => font.status === "error").map((font) => font.family),
        ...[...document.images]
          .filter((img) => img.naturalWidth === 0)
          .map((img) => img.getAttribute("src")),
      ]
    })
    if (missing.length > 0) throw new Error(`${html} could not load ${missing.join(", ")}`)
    await page.screenshot({ ...options, path: file, captureBeyondViewport: false })
  } finally {
    await page.close()
  }
}

const kb = (file) => `${Math.round(fs.statSync(file).size / 1024)} KB`
try {
  for (const v of VERSIONS) {
    const webp = path.join(REPO, "assets", `${v.banner}.webp`)
    const jpeg = path.join(out, v.preview)
    await capture(v.html, 2, webp, { type: "webp", quality: WEBP_QUALITY })
    await capture(v.html, 2, path.join(out, `${v.banner}.png`))
    await capture(v.html, 1, jpeg, { type: "jpeg", quality: JPEG_QUALITY })
    console.log(
      `${path.relative(REPO, webp)} ${kb(webp)}, ${path.relative(REPO, jpeg)} ${kb(jpeg)}`,
    )
    if (fs.statSync(jpeg).size > PREVIEW_LIMIT)
      console.warn(`${path.relative(REPO, jpeg)} is over GitHub's 1 MB limit for a social preview.`)
  }
} finally {
  await browser.close()
}
