// Generates the README feature banners: assets/readme/<locale>/<id>.webp. See README.md.
// Usage: node scripts/readme-banners/run.mjs [locale...] [--skip-capture]
//   locale          README languages to make (default: all in locales.mjs)
//   --skip-capture  reuse .output/shots/<locale> and only rebuild and render the banners
import { spawn, spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { EXT, HERE, WORK, WWW, requireFile } from "./config.mjs"
import { LOCALES } from "./locales.mjs"

const args = process.argv.slice(2)
const skipCapture = args.includes("--skip-capture")
const asked = args.filter((a) => !a.startsWith("--"))
const unknown = asked.filter((l) => !LOCALES.includes(l))
if (unknown.length > 0)
  throw new Error(`Unknown locale ${unknown.join(", ")}. Known: ${LOCALES.join(", ")}`)
const targets = asked.length > 0 ? asked : LOCALES

function run(script, env, scriptArgs = []) {
  const r = spawnSync(process.execPath, [path.join(HERE, script), ...scriptArgs], {
    stdio: "inherit",
    env: { ...process.env, ...env },
  })
  if (r.status !== 0) throw new Error(`${script} ${scriptArgs.join(" ")} failed for ${env.LOC}`)
}

// The flashcard banner shows the real card template, rendered by the monorepo's card engine.
async function bundleCardRenderer() {
  const esbuild = await import("esbuild")
  const entry = path.join(HERE, "capture/cloze-entry.js")
  const real = (pkg) =>
    fs.realpathSync(
      requireFile(
        path.join(WWW, "node_modules", pkg),
        "Run `pnpm install` and `pnpm build:www` in the monorepo.",
      ),
    )
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    minify: true,
    outfile: path.join(WORK, "cloze.js"),
    conditions: ["import"],
    define: { "process.env.NODE_ENV": '"production"' },
    // One React for the website, the card engine and the layout engine.
    alias: { react: real("react"), "react-dom": real("react-dom") },
    logLevel: "warning",
    plugins: [
      {
        name: "resolve-from-www",
        setup(build) {
          // The entry lives in this repo: resolve its imports the way apps/www does.
          build.onResolve({ filter: /^[^./]/ }, (a) =>
            a.importer === entry
              ? build.resolve(a.path, { kind: a.kind, resolveDir: WWW })
              : undefined,
          )
        },
      },
    ],
  })
}

function startMockLlm(loc) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(HERE, "capture/mock-llm.mjs")], {
      env: { ...process.env, LOC: loc },
      stdio: ["ignore", "pipe", "inherit"],
    })
    child.stdout.on("data", (d) => {
      if (String(d).includes("ready")) resolve(child)
    })
    child.on("exit", (code) => reject(new Error(`mock LLM exited with code ${code}`)))
  })
}

fs.mkdirSync(WORK, { recursive: true })
if (!skipCapture) {
  requireFile(
    path.join(EXT, "manifest.json"),
    "Run `pnpm build` first, or set BANNER_EXTENSION_DIR.",
  )
  await bundleCardRenderer()
}
for (const loc of targets) {
  if (!skipCapture) {
    const mock = await startMockLlm(loc)
    try {
      run("capture/capture.mjs", { LOC: loc }, ["selection", "dict", "sentence", "improve", "epub"])
      run("capture/capture.mjs", { LOC: loc }, ["annotate"])
      run("capture/review.mjs", { LOC: loc })
    } finally {
      mock.kill()
    }
  }
  run("build.mjs", { LOC: loc })
  run("render.mjs", { LOC: loc })
}
console.log(
  `Done. Check each language in ${path.relative(process.cwd(), WORK)}/banners-<locale>.html or in assets/readme/.`,
)
