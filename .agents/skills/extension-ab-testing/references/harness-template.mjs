/* Runs an experiment in real Chrome against a local stand-in for our API and PostHog. Copy this
 * file out of the repository, change the scenario at its end, and run it:
 *
 *   WXT_POSTHOG_HOST=https://ph.readfrog.app WXT_POSTHOG_API_KEY=phc_test WXT_GOOGLE_CLIENT_ID=test \
 *     WXT_ANALYTICS_DAILY_FEATURE_CACHE_ENABLED=true pnpm exec wxt build
 *   npm i puppeteer-core
 *   node harness-template.mjs <name> /abs/path/to/.output/chrome-mv3 "/abs/path/to/Google Chrome for Testing"
 *
 * The build stops without a key and an ID, but takes any. The host must be ph.readfrog.app: the
 * stand-in counts events and flag requests for that name only. The browser can reach nothing but
 * the stand-in, so no test event gets to the real project.
 *
 * It worked on 2026-12-29 with puppeteer-core 26.3.0, Chrome for Testing 158 and the
 * popup-mode-switch experiment. It needs openssl on the PATH.
 */
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer } from "node:https"
import { tmpdir } from "node:os"
import path from "node:path"
import { gunzipSync } from "node:zlib"
import puppeteer from "puppeteer-core"

const [name, extensionDir, chromePath] = process.argv.slice(2)
const work = mkdtempSync(path.join(tmpdir(), "rf-ab-"))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** What the stand-in answers, to change during a run, and what it has received. */
const api = { experiments: { [name]: true }, down: false, asks: [] }
const posthog = { events: [], flagRequests: 0 }

execFileSync(
  "openssl",
  ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=readfrog.app"].concat(
    ["-keyout", `${work}/key.pem`, "-out", `${work}/cert.pem`],
  ),
  { stdio: "ignore" },
)
const tls = { key: readFileSync(`${work}/key.pem`), cert: readFileSync(`${work}/cert.pem`) }

/** posthog-js sends gzip, or base64 in a form field. */
function readEvents(body) {
  const raw = body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body
  const text = raw.toString()
  const json = text.startsWith("data=")
    ? Buffer.from(decodeURIComponent(text.slice(5)), "base64").toString()
    : text
  const parsed = JSON.parse(json)
  return Array.isArray(parsed) ? parsed : (parsed.batch ?? [parsed])
}

const server = createServer(tls, async (req, res) => {
  const { hostname, pathname } = new URL(req.url, `https://${req.headers.host}`)
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const cors = {
    "access-control-allow-origin": req.headers.origin ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type, x-orpc-source",
  }
  const answer = (status, body) => {
    res.writeHead(status, { "content-type": "application/json", ...cors })
    res.end(JSON.stringify(body))
  }

  if (req.method === "OPTIONS") return answer(200, {})
  if (pathname.endsWith("/extensionExperiment/status")) {
    api.asks.push(req.headers)
    if (api.down) return req.socket.destroy()
    return answer(200, { json: { experiments: api.experiments } })
  }
  if (hostname === "ph.readfrog.app") {
    // The worst case: a project that says it has flags. The extension must not ask for them.
    if (/\/(array|config)/.test(pathname)) return answer(200, { hasFeatureFlags: true })
    if (/\/(flags|decide)/.test(pathname)) posthog.flagRequests++
    else posthog.events.push(...readEvents(Buffer.concat(chunks)))
    return answer(200, {})
  }
  if (hostname === "api.readfrog.app") {
    return answer(401, { json: { defined: false, code: "UNAUTHORIZED", status: 401, message: "" } })
  }
  // Opening a page of ours leaves a cookie, so that an ask with credentials would show.
  res.writeHead(200, {
    "content-type": "text/html",
    "set-cookie": "probe=1; Domain=readfrog.app; Path=/; Secure; SameSite=None",
  })
  res.end("<!doctype html><title>Tea</title><p>Tea began as a medicine and grew into a beverage.</p>")
})
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  pipe: true,
  enableExtensions: [extensionDir],
  defaultViewport: null,
  userDataDir: `${work}/profile`,
  args: [
    "--use-mock-keychain",
    "--password-store=basic",
    "--ignore-certificate-errors",
    // Without this a headless popup has almost no height.
    "--screen-info={0,0 1600x1200}",
    // posthog-js drops every event from a HeadlessChrome user agent.
    "--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
    `--host-resolver-rules=MAP *.readfrog.app 127.0.0.1:${server.address().port}, MAP * 127.0.0.1:9, EXCLUDE 127.0.0.1`,
    "--disable-features=LocalNetworkAccessChecks",
  ],
})

const findWorker = async () =>
  (
    await browser.waitForTarget(
      (target) => target.type() === "service_worker" && target.url().endsWith("/background.js"),
    )
  ).worker()
const inWorker = async (run, ...args) => (await findWorker()).evaluate(run, ...args)

/** The stored answer, as if it had been given `ms` earlier. */
const letTimePass = (ms) =>
  inWorker(async (ms) => {
    const { extensionExperiments: state } = await chrome.storage.local.get("extensionExperiments")
    await chrome.storage.local.set({
      extensionExperiments: { ...state, askedAt: state.askedAt - ms },
    })
  }, ms)

/** Opens the toolbar popup, lets `look` read it, and gives posthog-js time to send. */
async function openPopup(look) {
  const page = await browser.newPage()
  await page.goto("https://www.readfrog.app/")
  const opened = browser.waitForTarget((target) => target.url().includes("/popup.html"))
  const [installed] = (await browser.extensions()).values()
  await installed.triggerAction(page)
  const popup = await (await opened).asPage()
  await sleep(1500)
  const seen = await popup.evaluate(look)
  await popup.close().catch(() => {})
  await page.close()
  await sleep(3500)
  return seen
}

const exposures = () => posthog.events.filter((event) => event.event === "experiment_exposed")
const report = (step, seen) =>
  console.log(
    `${step}: shows ${seen} | asks ${api.asks.length} | exposures ${exposures().length} | flag requests ${posthog.flagRequests}`,
  )

// The scenario. `look` tells the arms apart; this one is the popup-mode-switch experiment's.
const look = () => (document.querySelector("[data-slot=button-group]") ? "test" : "today's version")
try {
  await findWorker()
  await sleep(2500)
  report("installed, nothing opened", "nothing")
  report("first popup", await openPopup(look))
  console.log("  arm:", exposures()[0]?.properties.variant)
  api.experiments = { [name]: false }
  await letTimePass(60 * 60 * 1000)
  report("stopped, the popup that asks", await openPopup(look))
  report("stopped, the popup after that", await openPopup(look))
  console.log("  the ask sent a cookie:", api.asks.some((headers) => headers.cookie !== undefined))
} finally {
  await browser.close()
  server.close()
  rmSync(work, { recursive: true, force: true })
}
