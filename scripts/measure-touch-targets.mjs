/**
 * How much of a phone's screen each of our controls on a web page takes a finger on, in a real
 * browser: what covers a control, or a control's enlarged hit area, shows in no unit test.
 *
 *   pnpm build && CHROME_PATH=<Chrome for Testing or Chromium> node scripts/measure-touch-targets.mjs
 *
 * Branded Chrome loads no extension from the command line. Fails when a control is too small, or
 * when a finger on what it shows presses the one beside it.
 */
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { setTimeout as wait } from "node:timers/promises"

const MIN_WIDTH = 28
const MIN_HEIGHT = 36
const EDGE_ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36 EdgA/158.0.0.0"
const ARTICLE = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:18px/1.7 Georgia;margin:20px}</style>
<h1>Night trains are back</h1><p>Sleeper services between Paris and Berlin returned last winter, and most cabins have been full since. Operators say they cannot buy carriages fast enough.</p><div style="height:1500px"></div>`
const DRAWING = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#eee"/></svg>',
)
const CHAPTER = `<!doctype html><html lang="ja"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}img{display:block;width:100%}</style>
${`<img class="viewerFixedImage" src="data:image/svg+xml,${DRAWING}">`.repeat(3)}`

const extension = path.resolve(process.argv[2] ?? ".output/chrome-mv3")
const screenshots = process.argv[3]
const chromePath = process.env.CHROME_PATH
if (!chromePath) throw new Error("Set CHROME_PATH to Chrome for Testing or Chromium")

const server = createServer(({ url }, response) => {
  response.setHeader("content-type", "text/html; charset=utf-8")
  response.end(url === "/chapter" ? CHAPTER : ARTICLE)
})
await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", resolve)
})
const pageUrl = `http://localhost:${server.address().port}/`
// By its name, one of the sites in `rules.json`.
const chapterUrl = `http://web-ace.localhost:${server.address().port}/chapter`

const profile = mkdtempSync(path.join(tmpdir(), "touch-targets-"))
const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    `--load-extension=${extension}`,
    "--disable-features=DisableLoadExtensionCommandLineSwitch",
    // Without these, macOS asks for the keychain and leaves the dialog behind.
    "--use-mock-keychain",
    "--password-store=basic",
    "--no-first-run",
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
)

function connect(url) {
  const socket = new WebSocket(url)
  const pending = new Map()
  const worlds = []
  let lastId = 0
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data)
    if (message.id) {
      pending.get(message.id)?.(message)
      pending.delete(message.id)
    } else if (message.method === "Runtime.executionContextsCleared") {
      worlds.length = 0
    } else if (message.method === "Runtime.executionContextCreated") {
      worlds.push(message.params.context)
    }
  })
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++lastId
      pending.set(id, ({ error, result }) =>
        error ? reject(new Error(`${method}: ${error.message}`)) : resolve(result),
      )
      socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
  return new Promise((resolve) => {
    socket.addEventListener("open", () => resolve({ send, worlds }))
  })
}

/**
 * Runs in the page. Walks out from each control's middle to where a finger stops hitting it, and
 * looks for another control lying over what it shows.
 */
function measureControls(place) {
  const isMoving = document.getAnimations().some(({ playState, effect }) => {
    return playState === "running" && effect.getComputedTiming().iterations !== Infinity
  })
  if (isMoving) return []

  const shadowOf = (element) =>
    element instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(element) : null
  const roots = []
  const collect = (root) => {
    for (const element of root.querySelectorAll("*")) {
      const shadow = shadowOf(element)
      if (shadow) {
        roots.push(shadow)
        collect(shadow)
      }
    }
  }
  collect(document)

  const hitAt = (x, y) => {
    let hit = null
    for (let root = document; root; root = shadowOf(hit)) {
      const next = root.elementFromPoint(x, y)
      if (!next || next === hit) break
      hit = next
    }
    return hit
  }
  // A menu lies over some of what was measured before it opened.
  const firstPlaces = (globalThis.firstPlaces ??= new Map())
  const controls =
    'button, [role="switch"], [role="menuitem"], [role="menuitemcheckbox"], [role="combobox"], [data-testid="floating-main-button"]'
  const nameOf = (control) =>
    (control.ariaLabel || control.dataset.testid || control.textContent).trim()
  return roots.flatMap((root) =>
    [...root.querySelectorAll(controls)].flatMap((control) => {
      const box = control.getBoundingClientRect()
      const x = Math.min(box.x + box.width / 2, innerWidth - 4)
      const y = box.y + box.height / 2
      const isHit = (atX, atY) => {
        const hit = hitAt(atX, atY)
        return hit !== null && (hit === control || control.contains(hit))
      }
      if (box.width < 3 || box.height < 3 || !isHit(x, y)) return []
      const reach = (dx, dy) => {
        let steps = 0
        while (steps < 80 && isHit(x + dx * (steps + 1), y + dy * (steps + 1))) steps++
        return steps
      }
      const covers = (atX, atY) => {
        const other = hitAt(atX, atY)?.closest(controls)
        return other && other !== control && !other.contains(control) && !control.contains(other)
          ? nameOf(other)
          : undefined
      }
      const edges = [0.05, 0.95].flatMap((part) => [
        covers(box.x + box.width * part, y),
        covers(x, box.y + box.height * part),
      ])
      if (!firstPlaces.has(control)) firstPlaces.set(control, place)
      return {
        isNew: firstPlaces.get(control) === place,
        name: nameOf(control),
        x,
        y,
        looks: [Math.round(box.width), Math.round(box.height)],
        takes: [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1],
        coveredBy: edges.find((name) => name !== undefined),
      }
    }),
  )
}

async function until(what, find, tries = 75) {
  for (let left = tries; left > 0; left--) {
    // A page on its way out takes its script's world with it, in the middle of a question.
    const found = await Promise.resolve(find()).catch(() => undefined)
    if (found) return found
    await wait(200)
  }
  throw new Error(`Waited too long for ${what}`)
}

const measureCall = (place) => `(${measureControls.toString()})(${JSON.stringify(place)})`
let tooSmall = 0
let covered = 0
try {
  const debuggerUrl = await new Promise((resolve, reject) => {
    chrome.on("exit", () => reject(new Error("Chrome did not start")))
    chrome.stderr.on("data", (chunk) => {
      const url = String(chunk).match(/ws:\/\/\S+/)?.[0]
      if (url) resolve(url)
    })
  })
  const { send, worlds } = await connect(debuggerUrl)
  const { targetId } = await send("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true })
  const page = (method, params) => send(method, params, sessionId)
  // Chrome has extensions of its own, so ours goes by its id, made from its path.
  const id = createHash("sha256").update(realpathSync(extension)).digest("hex").slice(0, 32)
  const origin = `chrome-extension://${id.replace(/./g, (digit) => {
    return String.fromCharCode(97 + Number.parseInt(digit, 16))
  })}`
  const findOurWorld = () => worlds.find((world) => world.origin === origin)
  const evaluate = async (expression) => {
    const world = await until("our script on the page", findOurWorld)
    const { result, exceptionDetails } = await page("Runtime.evaluate", {
      contextId: world.id,
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description)
    return result.value
  }

  await page("Emulation.setUserAgentOverride", { userAgent: EDGE_ANDROID })
  await page("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })
  await page("Emulation.setDeviceMetricsOverride", {
    width: 412,
    height: 780,
    deviceScaleFactor: 2,
    mobile: true,
  })
  await page("Page.enable")
  await page("Runtime.enable")

  // A page loaded before the extension has started gets none of it, and the first start writes
  // the settings.
  await until(
    "the extension to start (branded Chrome loads none)",
    async () => {
      await page("Page.navigate", { url: pageUrl })
      await wait(800)
      if (!findOurWorld()) return false
      return evaluate(`chrome.storage.local.get("config").then(async ({ config }) => {
      if (!config) return false
      await chrome.storage.local.set({ config: { ...config, uiLanguage: "en" } })
      return true
    })`)
    },
    15,
  )
  // The first start opens the website's guide over our page, which takes no touches behind it.
  await until(
    "the guide to open",
    async () => {
      const { targetInfos } = await send("Target.getTargets")
      const others = targetInfos.filter(
        (target) => target.type === "page" && target.targetId !== targetId,
      )
      const guide = others.find(({ url }) => url.includes("/guide/"))
      if (guide) await send("Target.closeTarget", { targetId: guide.targetId })
      return guide
    },
    25,
  ).catch(() => console.warn("No guide opened"))
  await page("Page.bringToFront")
  await page("Page.navigate", { url: pageUrl })
  const press = ({ x, y }, ms = 60) =>
    page("Input.synthesizeTapGesture", { x, y, duration: ms, gestureSourceType: "touch" })

  /**
   * Measures `place` once `sign`, a control only it has, is there and nothing moves any more.
   * `open` brings it up, again if a busy computer lost the press.
   */
  const measure = async (place, sign, open) => {
    let tries = 0
    let last = ""
    const rows = await until(`"${sign}" in the ${place}`, async () => {
      if (open && tries++ % 25 === 0) await open()
      const now = await evaluate(measureCall(place))
      // An opening panel still grows for a moment before it has an animation to show for it.
      const isStill = JSON.stringify(now) === last
      last = JSON.stringify(now)
      return isStill && now.some(({ name }) => name.startsWith(sign)) && now
    })
    console.log(`\n${place}`)
    for (const { name, looks, takes, coveredBy } of rows.filter(({ isNew }) => isNew)) {
      const isSmall = takes[0] < MIN_WIDTH || takes[1] < MIN_HEIGHT
      const isCovered = coveredBy !== undefined
      if (isSmall) tooSmall++
      if (isCovered) covered++
      const sizes = `looks ${looks.join("×")}, takes ${takes.join("×")}`
      const cover = isCovered ? `, "${coveredBy.slice(0, 28)}" lies over its edge` : ""
      console.log(
        `${isSmall || isCovered ? "✗" : " "} ${name.slice(0, 28).padEnd(28)} ${sizes}${cover}`,
      )
    }
    if (screenshots) {
      const { data } = await page("Page.captureScreenshot")
      writeFileSync(path.join(screenshots, `${place.replaceAll(" ", "-")}.png`), data, "base64")
    }
    return (name) => press(rows.find((row) => row.name.startsWith(name)))
  }
  const close = (sign) =>
    until(`"${sign}" to go`, async () => {
      await press({ x: 60, y: 400 })
      await wait(500)
      const now = await evaluate(measureCall("on the way out"))
      return now.length > 0 && !now.some(({ name }) => name.startsWith(sign))
    })

  const pressInColumn = await measure("floating button", "Toolkit")
  await measure("toolkit", "Hide floating button", () => pressInColumn("Toolkit"))
  await close("Hide floating button")

  const word = await evaluate(`(() => {
    const text = document.querySelector("p").firstChild
    const range = document.createRange()
    range.setStart(text, text.data.indexOf("winter"))
    range.setEnd(text, text.data.indexOf("winter") + 6)
    const box = range.getBoundingClientRect()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })()`)
  const select = () => press(word, 900)
  const pressInToolbar = await measure("selection toolbar", "More actions", select)
  await measure("more menu", "Hide selection toolbar", () => pressInToolbar("More actions"))
  await close("More actions")
  await measure("read aloud menu", "More languages", async () => {
    await select()
    await wait(1000)
    await pressInToolbar("Read aloud in")
  })
  await close("More languages")
  await measure("translation window", "Close", async () => {
    await select()
    await wait(1000)
    await pressInToolbar("Translation")
  })

  await evaluate(`chrome.storage.local.set({
    mangaAccess: { allowed: true, session: null, askedAt: Date.now() },
  })`)
  await page("Page.navigate", { url: chapterUrl })
  await measure("chapter of a manga", "Translate manga")
} finally {
  chrome.kill()
  server.close()
  await wait(500)
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
}

console.log(
  tooSmall || covered
    ? `\n${tooSmall} too small for a finger, ${covered} under another's edge`
    : "\nAll large enough for a finger",
)
process.exitCode = tooSmall || covered ? 1 : 0
