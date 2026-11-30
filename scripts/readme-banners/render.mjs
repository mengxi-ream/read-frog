// Shoots every banner in .output/banners-<locale>.html as a 2x WebP: assets/readme/<locale>/<id>.webp.
// Usage: LOC=ja node render.mjs [id...]
import fs from "node:fs"
import path from "node:path"
import { launch } from "puppeteer-core"
import { ASSETS_OUT, REPO, WORK, chromePath, requireFile } from "./config.mjs"

const LOC = process.env.LOC || "en"
const only = process.argv.slice(2)
const html = requireFile(path.join(WORK, `banners-${LOC}.html`), "Run build.mjs first.")
const out = path.join(ASSETS_OUT, LOC)
fs.mkdirSync(out, { recursive: true })

const browser = await launch({
  executablePath: chromePath(),
  headless: true,
  args: ["--font-render-hinting=none"],
})
const page = await browser.newPage()
page.on("console", (m) => {
  if (m.type() === "warn" || m.type() === "error") console.warn(`[${LOC}] ${m.text()}`)
})
await page.setViewport({ width: 1520, height: 900, deviceScaleFactor: 2 })
await page.goto(`file://${html}`, { waitUntil: "networkidle0" })
await page.evaluate(async () => {
  await document.fonts.ready
  window.__fit()
})
const ids = await page.$$eval("section.stage", (els) => els.map((e) => e.id))
for (const id of ids) {
  if (only.length > 0 && !only.includes(id)) continue
  const el = await page.$(`#${id}`)
  await el.screenshot({
    path: path.join(out, `${id}.webp`),
    type: "webp",
    quality: 82,
    omitBackground: true,
  })
}
await browser.close()
console.log("rendered", path.relative(REPO, out), (only.length > 0 ? only : ids).join(" "))
