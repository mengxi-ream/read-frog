// Captures the real extension UI with the production build installed in Chrome for Testing.
// The built-in actions (and annotation glosses) answer from mock-llm.mjs, which must be running.
// Usage: LOC=ja node capture.mjs selection dict sentence improve epub
//        LOC=ja node capture.mjs annotate   (separately: it routes selection translation to the mock)
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { TargetType, launch } from "puppeteer-core"
import { EXT, HERE, MOCK_LLM_PORT, WORK, chromePath, requireFile } from "../config.mjs"
import { locale } from "../locales.mjs"

const LOC = process.env.LOC || "en"
const loc = locale(LOC)
const X = loc.ext
const OUT = path.join(WORK, "shots", LOC)
fs.mkdirSync(OUT, { recursive: true })
const PAGES = path.join(HERE, "capture/pages")
const PORT = 8731
const scen = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
requireFile(path.join(EXT, "manifest.json"), "Run `pnpm build` first, or set BANNER_EXTENSION_DIR.")

// Test pages are served from a real host name: content scripts do not run on file:// URLs.
const server = http
  .createServer((req, res) => {
    const f = path.basename(req.url.split("?")[0])
    const fp = path.join(PAGES, f)
    if (!f.endsWith(".html") || !fs.existsSync(fp)) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(fs.readFileSync(fp))
  })
  .listen(PORT)

const browser = await launch({
  executablePath: chromePath(),
  headless: true,
  pipe: true,
  enableExtensions: true,
  args: [
    "--use-mock-keychain",
    "--password-store=basic",
    `--host-resolver-rules=MAP read.example.com 127.0.0.1:${PORT}`,
    "--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable",
    `--lang=${loc.ui}`,
    "--font-render-hinting=none",
  ],
})
const { id } = await browser.installExtension(EXT)
const swTarget = await browser.waitForTarget(
  (t) => t.type() === TargetType.SERVICE_WORKER && t.url().includes(id),
)
const sw = await swTarget.worker()
// Configure the fresh install: interface and target language, dark theme, and the built-in
// actions on a DeepSeek provider whose base URL is the mock LLM.
let patched
for (let i = 0; i < 40; i++) {
  try {
    patched = await sw.evaluate(
      async (glossViaMock, ui, target, mockUrl) => {
        const { config } = await chrome.storage.local.get("config")
        if (!config) return "no-config"
        config.floatingButton.enabled = false
        config.uiLanguage = ui
        config.language.targetCode = target
        const ms = config.providersConfig.find((p) => p.provider === "microsoft-translate")
        config.selectionToolbar.features.translate.providerId = ms.id
        let ds = config.providersConfig.find((p) => p.provider === "deepseek")
        if (!ds) {
          ds = {
            id: "mock-ds",
            name: "DeepSeek",
            enabled: true,
            provider: "deepseek",
            model: { model: "deepseek-flash", isCustomModel: false, customModel: null },
          }
          config.providersConfig.push(ds)
        }
        Object.assign(ds, { enabled: true, baseURL: mockUrl, apiKey: "sk-mock" })
        for (const k of ["dictionary", "sentenceAnalysis", "improveWriting"])
          config.selectionToolbar.builtInActions[k].providerId = ds.id
        if (glossViaMock) config.selectionToolbar.features.translate.providerId = ds.id
        config.selectionToolbar.unpinned = []
        if (config.selectionToolbar.noteSuggestion)
          config.selectionToolbar.noteSuggestion.enabled = false
        await chrome.storage.local.set({
          config,
          theme: "dark",
          lastViewedBlogDate: "2099-01-01T00:00:00.000Z",
        })
        return JSON.stringify({
          ui: config.uiLanguage,
          target: config.language?.targetCode,
          order: config.selectionToolbar.order,
        })
      },
      scen.includes("annotate"),
      loc.ui,
      loc.target,
      `http://127.0.0.1:${MOCK_LLM_PORT}/v1`,
    )
    if (patched !== "no-config") break
  } catch {}
  await sleep(500)
}
if (!patched || patched === "no-config")
  throw new Error("Could not configure the extension: no config in storage")
await sleep(800)
for (const p of await browser.pages())
  if (!p.url().startsWith("about:blank")) await p.close().catch(() => {})

async function open(file, W, H, dpr) {
  const page = await browser.newPage()
  await page.setViewport({ width: W, height: H, deviceScaleFactor: dpr })
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }])
  await page.goto(`http://read.example.com/${file}`, { waitUntil: "networkidle0" })
  await page.evaluate(() => document.fonts.ready)
  await sleep(2500)
  return page
}
async function select(page, elId) {
  const r = await page.evaluate((target) => {
    const el = document.getElementById(target)
    const rg = document.createRange()
    rg.selectNodeContents(el)
    const rs = [...rg.getClientRects()]
    const a = rs[0],
      b = rs[rs.length - 1]
    return { x1: a.left + 1, y1: a.top + a.height / 2, x2: b.right - 1, y2: b.top + b.height / 2 }
  }, elId)
  await page.mouse.move(r.x1, r.y1)
  await page.mouse.down()
  for (let i = 1; i <= 14; i++)
    await page.mouse.move(r.x1 + ((r.x2 - r.x1) * i) / 14, r.y1 + ((r.y2 - r.y1) * i) / 14)
  await page.mouse.up()
  await sleep(1500)
  return r
}
const buttons = (page) =>
  page.evaluate(() => {
    const out = []
    const walk = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) walk(el.shadowRoot)
        if (el.tagName === "BUTTON") {
          const b = el.getBoundingClientRect()
          if (b.width)
            out.push({
              label: el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30),
              x: b.x + b.width / 2,
              y: b.y + b.height / 2,
            })
        }
      }
    }
    walk(document)
    return out
  })
const popover = (page, title) =>
  page.evaluate((wanted) => {
    let h2
    const walk = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) walk(el.shadowRoot)
        if (
          el.tagName === "H2" &&
          el.textContent.trim() === wanted &&
          el.getBoundingClientRect().width
        )
          h2 = el
      }
    }
    walk(document)
    if (!h2) return null
    const tb = h2.getBoundingClientRect()
    // The card is the widest ancestor of the title that is still narrower than the page.
    let el = h2
    let best = null
    while (el) {
      const b = el.getBoundingClientRect()
      if (b.height > 0 && b.width < 900 && (!best || b.width >= best.w))
        best = { x: b.x, y: b.y, w: b.width, h: b.height, r: getComputedStyle(el).borderRadius }
      el = el.parentElement || el.parentNode?.host
    }
    return { title: { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 }, rect: best }
  }, title)
async function textLen(page, title) {
  return page.evaluate((wanted) => {
    let n = 0
    const walk = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) walk(el.shadowRoot)
        if (el.tagName === "H2" && el.textContent.trim() === wanted) {
          let p = el
          for (let i = 0; i < 6 && p.parentElement; i++) p = p.parentElement
          n = p.textContent.length
        }
      }
    }
    walk(document)
    return n
  }, title)
}
async function dragTo(page, title, TX, TY) {
  const f = await popover(page, title)
  if (!f) {
    const h2s = await page.evaluate(() => {
      const o = []
      const w = (r) => {
        for (const el of r.querySelectorAll("*")) {
          if (el.shadowRoot) w(el.shadowRoot)
          if (/^H[1-4]$/.test(el.tagName))
            o.push(el.tagName + ":" + el.textContent.trim().slice(0, 40))
        }
      }
      w(document)
      return o
    })
    throw new Error("no popover " + title + " " + JSON.stringify(h2s))
  }
  // grab the header just left of the title text
  const gx = f.title.x,
    gy = f.title.y
  await page.mouse.move(gx, gy)
  await page.mouse.down()
  const dx = TX - f.rect.x,
    dy = TY - f.rect.y
  for (let i = 1; i <= 18; i++) await page.mouse.move(gx + (dx * i) / 18, gy + (dy * i) / 18)
  await page.mouse.up()
  await sleep(700)
}
async function clickBtn(page, re) {
  const bs = await buttons(page)
  const b = bs.find((x) => (typeof re === "string" ? x.label === re : re.test(x.label || "")))
  if (!b) throw new Error(`no button ${re}: ${JSON.stringify(bs.map((x) => x.label))}`)
  await page.mouse.move(b.x, b.y)
  await sleep(300)
  await page.mouse.click(b.x, b.y)
}
async function settle(page, title) {
  let last = -1,
    same = 0
  for (let i = 0; i < 60; i++) {
    const n = await textLen(page, title)
    if (n === last && n > 0) {
      if (++same >= 4) break
    } else same = 0
    last = n
    await sleep(300)
  }
}

for (const s of scen) {
  if (s === "annotate") {
    const W = 1152,
      H = 384,
      DPR = 2.5
    const page = await open("anno.html", W, H, DPR)
    await page.mouse.click(W - 20, 30)
    await page.keyboard.down("Alt")
    await page.keyboard.down("Shift")
    await page.keyboard.press("KeyP")
    await page.keyboard.up("Shift")
    await page.keyboard.up("Alt")
    await sleep(1200)
    for (const word of ["a1", "a2", "a3", "a4"]) {
      await select(page, word)
      await sleep(Number(process.env.AW || 2500))
      await page.evaluate(() => getSelection().removeAllRanges())
      await page.mouse.move(W - 20, 30)
      await sleep(400)
    }
    await page.mouse.move(W - 6, H - 6)
    await sleep(1500)
    // Glosses only appear when the annotated block is not clipped (isLeadingUnsafe); check they did.
    const text = await page.evaluate(() => {
      const parts = []
      const walk = (root) => {
        for (const el of root.querySelectorAll("*")) {
          if (el.shadowRoot) {
            parts.push(el.shadowRoot.textContent)
            walk(el.shadowRoot)
          }
        }
      }
      walk(document)
      return parts.join(" ")
    })
    const missing = Object.values(loc.T.gloss).filter((g) => !text.includes(g))
    if (missing.length > 0)
      console.warn(`[${LOC}] annotation glosses missing: ${missing.join(", ")}`)
    await page.screenshot({ path: `${OUT}/annotate.png` })
    console.log(`[${LOC}] captured annotate`)
    await page.close()
    continue
  }
  if (s === "selection") {
    const W = 1152,
      H = 384,
      DPR = 2.5
    const page = await open("sel.html", W, H, DPR)
    await select(page, "t")
    await page.screenshot({ path: `${OUT}/sel-a.png` })
    await clickBtn(page, X.translation)
    await sleep(4000)
    const TX = Number(process.env.TX || 640),
      TY = Number(process.env.TY || 78)
    await dragTo(page, "Translation", TX, TY) // the popover title is hardcoded English (translate-button/provider.tsx)
    await page.mouse.move(4, H - 4)
    await sleep(800)
    const f = await popover(page, "Translation")
    await page.screenshot({ path: `${OUT}/sel-b.png` })
    fs.writeFileSync(`${OUT}/sel-rect.json`, JSON.stringify({ W, H, ...f.rect }))
    console.log(`[${LOC}] captured selection`)
    await page.close()
    continue
  }
  const map = {
    dict: ["dict", X.dictionary, X.dictionary],
    epub: ["epub", X.dictionary, X.dictionary],
    sentence: ["sentence", X.sentenceAnalysis, X.sentenceAnalysis],
    improve: ["improve", X.improveWriting, X.improveWriting],
  }
  const [elId, re, title] = map[s]
  const page = await open("act.html", 1440, 1500, 3)
  await select(page, elId)
  await clickBtn(page, re)
  await sleep(1500)
  await settle(page, title)
  await dragTo(page, title, 420, 40)
  await page.evaluate((thinking) => {
    const walk = (root) => {
      for (const el of root.querySelectorAll("*")) {
        if (el.shadowRoot) walk(el.shadowRoot)
        if (el.children.length === 0 && el.textContent.trim() === thinking) {
          let p = el
          while (p && !/border/.test(p.getAttribute?.("class") || "")) p = p.parentElement
          ;(p || el).style.display = "none"
        }
      }
    }
    walk(document)
  }, X.thinkingComplete)
  await page.mouse.move(4, 1490)
  await sleep(900)
  const f = await popover(page, title)
  const M = 48
  const clip = {
    x: f.rect.x - M,
    y: f.rect.y - M,
    width: f.rect.w + 2 * M,
    height: f.rect.h + 2 * M,
  }
  await page.screenshot({ path: `${OUT}/${s}.png`, clip, omitBackground: true })
  fs.writeFileSync(`${OUT}/${s}.json`, JSON.stringify({ M, ...f.rect }))
  console.log(`[${LOC}] captured ${s}`)
  await page.close()
}
await browser.close()
server.close()
