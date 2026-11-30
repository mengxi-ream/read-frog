// The website's review page, rebuilt from the real component class strings and the site's
// compiled CSS. The card itself is the real cloze template, rendered by the monorepo's card
// engine (cloze-entry.js, bundled by run.mjs). Shot as a 1440x480 banner at 2x.
// Usage: LOC=ja Z=0.9 node review.mjs
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { launch } from "puppeteer-core"
import { HERE, WORK, WWW, chromePath, requireFile } from "../config.mjs"
import { locale } from "../locales.mjs"

const LOC = process.env.LOC || "en"
const loc = locale(LOC)
const W = loc.web,
  F = loc.ext.dictFields,
  TE = loc.T.dictE
const cardValues = {
  [F.Term]: "ephemeral",
  [F.Phonetic]: "/ɪˈfem.ər.əl/",
  [F.PartOfSpeech]: TE.pos,
  [F.Sentence]: "Fame on the internet is often ephemeral, gone before the next scroll.",
  [F.SentenceTerm]: JSON.stringify([{ text: "ephemeral" }]),
  [F.Definition]: TE.def,
  [F.SentenceTranslation]: TE.tr,
  [F.MemoryTips]: "",
  [F.Difficulty]: "C1",
}
const ASSETS = requireFile(
  path.join(WWW, ".output/public/assets"),
  "Build the website first: run `pnpm build:www` in the monorepo.",
)
const APP_CSS = fs.readdirSync(ASSETS).find((f) => /^app-.*\.css$/.test(f))
if (!APP_CSS) throw new Error(`No app-*.css in ${ASSETS}`)
const BUNDLE = requireFile(path.join(WORK, "cloze.js"), "run.mjs bundles it; see README.md.")
const icon = (n, cls = "") =>
  fs
    .readFileSync(path.join(HERE, "icons/ui", `${n}.svg`), "utf8")
    .replace(/<svg([^>]*?)class="[^"]*"/, "<svg$1")
    .replace("<svg", `<svg class="${cls}"`)
    .replace(/width="24"\s+height="24"/, "")

const btnBase =
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
const solidBevel = "border-(--btn-edge) bg-(--btn-fill) bg-clip-border shadow-(--btn-bevel)"
const V = {
  default: `${solidBevel} text-primary-foreground [--btn-bevel:var(--primary-bevel)] [--btn-edge:var(--primary-edge)] [--btn-fill-active:var(--primary-active)] [--btn-fill-hover:var(--primary-hover)] [--btn-fill:var(--primary)] [--btn-press:var(--primary-press)]`,
  outline: "border-border bg-background dark:border-input dark:bg-input/30",
  destructive: "bg-destructive/10 text-destructive dark:bg-destructive/20",
}
const S = {
  sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] [&_svg:not([class*='size-'])]:size-3.5",
  lg: "h-9 gap-1.5 px-2.5",
  "icon-sm": "size-7 rounded-[min(var(--radius-md),12px)]",
}
// tailwind-merge drops the base border-transparent whenever the variant sets a border colour
const btn = (v, s, inner, cls = "") =>
  `<button class="${v === "destructive" ? btnBase : btnBase.replace(" border-transparent", "")} ${V[v]} ${S[s]} ${cls}">${inner}</button>`
const kbd = (t) =>
  `<kbd data-slot="kbd" class="pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 rounded-sm bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none">${t}</kbd>`
const badgeOutline =
  "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border font-medium whitespace-nowrap h-5 px-2 py-0.5 text-xs border-border text-foreground"

const stats = [
  ["8", "text-accent", false],
  ["3", "text-warning", false],
  ["24", "text-success", true],
]
const badge = `<span class="${badgeOutline} gap-1 font-mono tabular-nums">${stats
  .map(
    ([n, c, cur], i) =>
      `${i ? '<span class="text-muted-foreground">+</span>' : ""}<span class="font-semibold ${c}" ${cur ? 'style="text-decoration:underline;text-decoration-thickness:1.5px;text-underline-offset:2px"' : ""}>${n}</span>`,
  )
  .join("")}</span>`

// intervals formatted as the site does (lib/intl formatReviewInterval: Intl unit, short)
const ivl = (v, unit) =>
  new Intl.NumberFormat(loc.lang, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(v)
const ratings = [
  [W.again, "destructive", "1", ivl(1, "minute")],
  [W.hard, "default", "2", ivl(6, "minute")],
  [W.good, "default", "3", ivl(3, "day")],
  [W.easy, "default", "4", ivl(8, "day")],
]

const face = (inner) =>
  `<div class="flex min-h-24 flex-col overflow-hidden px-5 py-6"><div class="min-h-0 flex-1">${inner}</div></div>`

// The page at 90% zoom, so the whole review screen fits in the banner.
const Z = 0.9
const html = `<!doctype html><html class="dark" lang="${loc.lang}"><head><meta charset="utf-8">
<link rel="stylesheet" href="/assets/${APP_CSS}">
<style>
html,body{margin:0;background:#08090A!important;overflow:hidden;-webkit-font-smoothing:antialiased}
.frame{position:absolute;left:${96 / Z}px;top:${30 / Z}px;width:${1248 / Z}px;height:${520 / Z}px;border-radius:16px;overflow:hidden;background:var(--background);border:1px solid rgba(255,255,255,.075);
  -webkit-mask-image:linear-gradient(180deg,#000 80%,transparent 100%)}
svg{display:block}
</style></head>
<body class="font-sans text-foreground">
<div class="frame"><main style="padding:20px 24px 0">
  <div class="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-6">
    <header class="flex shrink-0 items-center justify-between gap-2">
      ${badge}
      <div class="ml-auto flex items-center gap-2">
        ${btn("outline", "sm", `${icon("device-mobile")}${W.onPhone}`)}
        ${btn("outline", "sm", `${icon("history")}${W.undo}${kbd("⌘Z")}`)}
        ${btn("outline", "icon-sm", icon("dots-vertical"))}
      </div>
    </header>
    <section class="flex min-h-0 flex-1 flex-col"><div class="flex min-h-0 flex-1 items-center justify-center">
      <div class="relative flex w-full flex-col rounded-xl border bg-card text-card-foreground shadow-lg shadow-foreground/5 dark:shadow-none dark:ring-1 dark:ring-foreground/10">
        <span class="${badgeOutline} absolute top-0 left-5 max-w-[calc(100%-2.5rem)] -translate-y-1/2 truncate bg-card" id="tpl-name">Dictionary</span>
        <div class="grid min-h-0 grid-cols-1">
          ${face('<div id="face-front"></div>')}
          ${process.env.SIDE === "front" ? "" : `<div data-slot="separator" class="shrink-0 bg-border h-px w-full"></div>${face('<div id="face-back"></div>')}`}
        </div>
      </div>
    </div></section>
    <footer class="shrink-0">
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        ${ratings
          .map(
            ([l, v, h, interval]) => `<div class="flex min-w-0 flex-col gap-1">
          <span class="text-center text-xs tabular-nums text-muted-foreground">${interval}</span>
          ${btn(v, "lg", `${l}${kbd(h)}`, "w-full")}</div>`,
          )
          .join("")}
      </div>
    </footer>
  </div>
</main></div>
<script src="/cloze.js"></script>
<script>
document.getElementById("tpl-name").textContent = window.__setup(${JSON.stringify(cardValues)}, ${JSON.stringify(W.clozeHint)})
window.__mount(document.getElementById("face-front"), "front")
const b = document.getElementById("face-back"); if (b) window.__mount(b, "back")
</script>
</body></html>`

const server = http
  .createServer((req, res) => {
    const u = req.url.split("?")[0]
    if (u === "/cloze.js") {
      res.writeHead(200, { "content-type": "text/javascript" })
      res.end(fs.readFileSync(BUNDLE))
      return
    }
    if (u.startsWith("/assets/")) {
      const f = path.join(ASSETS, u.slice(8))
      if (!fs.existsSync(f)) {
        res.writeHead(404)
        res.end()
        return
      }
      const t = f.endsWith(".css")
        ? "text/css"
        : f.endsWith(".woff2")
          ? "font/woff2"
          : "application/octet-stream"
      res.writeHead(200, { "content-type": t })
      res.end(fs.readFileSync(f))
      return
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(html)
  })
  .listen(8741)
const browser = await launch({
  executablePath: chromePath(),
  headless: true,
  args: ["--font-render-hinting=none", `--lang=${loc.ui}`],
})
const page = await browser.newPage()
await page.setViewport({
  width: Math.round(1440 / Z),
  height: Math.round(480 / Z),
  deviceScaleFactor: 2 * Z,
})
page.on("console", (m) => {
  if (m.type() === "warn" || m.type() === "error")
    console.warn(`[${LOC}] ${m.text().slice(0, 300)}`)
})
page.on("pageerror", (e) => console.warn(`[${LOC}] ${e.message.slice(0, 300)}`))
await page.goto("http://127.0.0.1:8741/", { waitUntil: "networkidle0" })
await page.evaluate(() => document.fonts.ready)
await new Promise((r) => setTimeout(r, 1200))
const out = path.join(WORK, "shots", LOC)
fs.mkdirSync(out, { recursive: true })
await page.screenshot({ path: path.join(out, "flashcards.png") })
console.log(`[${LOC}] captured flashcards`)
await browser.close()
server.close()
