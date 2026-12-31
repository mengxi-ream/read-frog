import { readFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import ViteYaml from "@modyfi/vite-plugin-yaml"
import { defineConfig } from "wxt"
import { z } from "zod"
import { escapeNoncharactersPlugin, holdsNoncharacter } from "./scripts/escape-noncharacters"
import {
  createExtensionClientEnvSchema,
  isLocalPackagesEnabled,
  LOCAL_PACKAGES_DEDUPE,
  resolveExtensionEnv,
} from "./src/env/shared"
import { CONTENT_LOADER_SCRIPT_FILE } from "./src/utils/content-runtime/parts"

const WXT_API_KEY_PATTERN = /^WXT_.*API_KEY/
// entrypoints/content-runtime, the ES module behind every page's content scripts
const CONTENT_RUNTIME_NAME = "content-runtime"
// Entrypoints whose files run in a page. Chrome refuses to inject a file with a
// Unicode noncharacter in it (see escape-noncharacters); only the content
// runtime's, which are imported, could have one.
const IN_PAGE_ENTRYPOINT_TYPES = new Set(["content-script", "unlisted-script"])
// The most a script that goes into every iframe of a page may weigh, as a news
// page has hundreds of them. An import that reached Zod once took the iframe
// selection trigger from 8 to 108 KB, and nobody noticed (#2428).
const EVERY_IFRAME_SCRIPT_MAX_BYTES = 30_000
const ALLOWED_BUNDLED_API_KEYS = new Set(["WXT_POSTHOG_API_KEY"])
const useLocalPackages = isLocalPackagesEnabled(process.env)
const shouldSkipEnvValidation = process.env.WXT_SKIP_ENV_VALIDATION === "true"
// Root of the read-frog monorepo whose source is aliased in when developing
// with local packages. Defaults to the sibling checkout; override with
// WXT_MONOREPO_PATH to point at a git worktree (relative or absolute).
const monorepoRoot = process.env.WXT_MONOREPO_PATH
  ? path.resolve(process.env.WXT_MONOREPO_PATH)
  : path.resolve(__dirname, "../read-frog-monorepo")

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: "src",
  imports: false,
  modules: ["@wxt-dev/module-react", "@wxt-dev/i18n/module"],
  manifestVersion: 3,
  // WXT top level alias - will be automatically synced to tsconfig.json paths and Vite alias
  alias: useLocalPackages
    ? {
        "@read-frog/definitions": path.resolve(monorepoRoot, "packages/definitions/src"),
        "@read-frog/api-contract": path.resolve(monorepoRoot, "packages/api-contract/src"),
        "@read-frog/layout-engine": path.resolve(monorepoRoot, "packages/layout-engine/src"),
        "@read-frog/providers": path.resolve(monorepoRoot, "packages/providers/src"),
      }
    : {},
  manifest: ({ mode, browser }) => ({
    name: "__MSG_extName__",
    description: "__MSG_extDescription__",
    default_locale: "en",
    // Fixed extension ID for development
    ...(mode === "development" &&
      (browser === "chrome" || browser === "edge") && {
        key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAw2KhiXO2vySZtPu5pNSbyKhYavh8Be7gXmCZt8aJf6tQ/L3JK0qzL+3JSc/o20td3Jw+B2Dcw+EI93NAZr24xKnTNXQiJpuIuHb8xLXD0Ra/HrTVi4TJIhPdESogoG4uL6CD/F3TxfZJ2trX4Bt9cdAw1RGGeU+xU0g+YFfEka4ZUCpFAmTEw9H3/DU+nCp8yGaJWyiVgCTcFe38GZKEPt0iMJkTw956wz/iiafLx0pNG/RaztG9cAPoQOD2+SMFaeQ+b/G4OG17TYhzb09AhNBl6zSJ3jTKHSwuedCFwCce8Q/EchJfQZv71mjAE97bzwvkDYPCLj31Z5FE8HntMwIDAQAB",
      }),
    permissions: [
      "storage",
      // The glossary is the only user-authored, non-regenerable data the
      // extension stores locally. Without this, IndexedDB is "best-effort" and
      // the browser may evict it under disk pressure — fine for the translation
      // caches, data loss for a term list the user typed by hand. It also lifts
      // the 10 MB quota the 20,000-term cap would otherwise sit close to.
      "unlimitedStorage",
      "tabs",
      "alarms",
      "cookies",
      "contextMenus",
      // Safari has none of identity, offscreen or sidePanel, and its build has no
      // offscreen or side panel page, so its manifest doesn't ask for them.
      ...(browser !== "safari" ? ["identity"] : []),
      "scripting",
      "webNavigation",
      // Manga translation fetches a page's picture with the Referer the page's own request
      // has, which many manga sites require (background/manga/fetch-image.ts), and where a site
      // refuses the background all the same, lets the page read that one picture for a moment
      // (background/manga/read-leave.ts). No warning: it acts only where the host permissions
      // below already reach. Safari's manifest leaves it out, as neither works there: it applies
      // no such rule to an extension's own requests, and takes one that changes an answer's
      // headers without applying it (27.2).
      ...(browser !== "safari" ? ["declarativeNetRequestWithHostAccess"] : []),
      ...(browser !== "firefox" && browser !== "safari" ? ["offscreen", "sidePanel"] : []),
    ],
    host_permissions: [
      "*://*/*", // Required for scripting.executeScript in any frame
    ],
    // Allow images/SVGs referenced by content-script UI <img> tags to be loaded from
    // moz-extension:// URLs on regular pages. Firefox enforces this more strictly.
    web_accessible_resources: [
      {
        resources: ["assets/*.png", "assets/*.svg", "assets/*.webp"],
        matches: ["*://*/*", "file:///*"],
      },
      // The shared content runtime the loader content script imports, and its
      // chunks. No `use_dynamic_url`: Chrome 130 and 131 block a content
      // script's import() of a dynamic URL with the content script CSP
      // (crbug.com/363027634, fixed in 132), so nothing would load there. The
      // chunks couldn't use one anyway, since Chrome resolves a module's
      // relative imports against the extension's static id.
      {
        resources: [`${CONTENT_RUNTIME_NAME}.js`, `${CONTENT_RUNTIME_NAME}/*`],
        matches: ["*://*/*", "file:///*"],
      },
      // The side panel's page as the page shows it, where the browser has no panel of its own
      // to open (utils/in-page-panel.ts).
      {
        resources: ["in-page-panel.html"],
        matches: ["*://*/*", "file:///*"],
      },
      // The popup's page as the floating button's gear shows it beside itself (utils/in-page-popup.ts).
      {
        resources: ["in-page-popup.html"],
        matches: ["*://*/*", "file:///*"],
      },
    ],
    // Firefox-specific settings for MV3
    ...(browser === "firefox" && {
      // Override default CSP to exclude `upgrade-insecure-requests` (Firefox MV3 default),
      // which would upgrade custom provider HTTP URLs (e.g. LAN) to HTTPS.
      content_security_policy: {
        extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
      },
      browser_specific_settings: {
        gecko: {
          id: "{bd311a81-4530-4fcc-9178-74006155461b}",
          strict_min_version: "140.0",
          data_collection_permissions: {
            required: ["none"],
            optional: ["technicalAndInteraction"],
          },
        },
        // The same package. 142 is the first Android version with the data collection
        // permissions above.
        gecko_android: { strict_min_version: "142.0" },
      },
    }),
  }),
  zip: {
    includeSources: ["**/*", ".env.production"],
    excludeSources: ["docs/**/*", "assets/**/*", "repos/**/*", "readmes/**/*"],
  },
  hooks: {
    // With local packages the bundle holds @read-frog/layout-engine's readable
    // source, which must never leave this machine.
    "zip:start": () => {
      if (useLocalPackages) throw new Error("Do not zip a build made with local packages")
    },
    // WXT names the toolbar button after the popup page's title, "Popup | Read Frog", which is what
    // Firefox on Android lists the extension by in its menu.
    "build:manifestGenerated": (_wxt, manifest) => {
      if (manifest.action) manifest.action.default_title = "__MSG_name__"
    },
    // On the files themselves, as it is the bundler that decides how a character is written:
    // a new version of it left Chat unable to read any page (1.71.0), with every test passing.
    "build:done": async (wxt, output) => {
      for (const { entrypoints, chunks } of output.steps) {
        const built = [entrypoints].flat()
        if (!built.some(({ type }) => IN_PAGE_ENTRYPOINT_TYPES.has(type))) continue
        const runsInAllFrames = built.some(
          (entrypoint) =>
            entrypoint.type === "content-script" &&
            entrypoint.options.allFrames &&
            entrypoint.options.matches?.includes("*://*/*"),
        )
        for (const { fileName } of chunks) {
          if (!/\.(?:js|css)$/.test(fileName)) continue
          const code = await readFile(path.join(wxt.config.outDir, fileName), "utf8")
          if (holdsNoncharacter(code)) {
            throw new Error(`${fileName} holds a Unicode noncharacter, so Chrome will not load it`)
          }
          // The background puts the loader into the iframes of a translated page. Not
          // checked on the dev server, whose files are unminified and carry an inline
          // source map.
          const goesIntoEveryIframe =
            runsInAllFrames || `/${fileName}` === CONTENT_LOADER_SCRIPT_FILE
          if (
            goesIntoEveryIframe &&
            wxt.config.command === "build" &&
            code.length > EVERY_IFRAME_SCRIPT_MAX_BYTES
          ) {
            throw new Error(
              `${fileName} goes into every iframe of a page, so it may weigh ${EVERY_IFRAME_SCRIPT_MAX_BYTES} bytes at most, not ${code.length}`,
            )
          }
        }
      }
    },
    "vite:build:extendConfig": (entrypoints, viteConfig) => {
      const entrypoint = entrypoints.length === 1 ? entrypoints[0] : undefined
      if (entrypoint && IN_PAGE_ENTRYPOINT_TYPES.has(entrypoint.type)) {
        viteConfig.plugins = [...(viteConfig.plugins ?? []), escapeNoncharactersPlugin()]
      }
      if (entrypoint?.type === "unlisted-script" && entrypoint.name === CONTENT_RUNTIME_NAME) {
        // WXT builds every script as one IIFE. The content runtime is imported
        // as an ES module instead, so it can leave code (such as the locales
        // it doesn't use) in chunks that load when needed.
        if (viteConfig.build?.lib) viteConfig.build.lib.formats = ["es"]
        const output = viteConfig.build?.rollupOptions?.output
        for (const outputOptions of Array.isArray(output) ? output : output ? [output] : []) {
          outputOptions.chunkFileNames = `${CONTENT_RUNTIME_NAME}/[name]-[hash].js`
          outputOptions.assetFileNames = "assets/[name]-[hash].[ext]"
          // Vite keeps whitespace and pure annotations in ES library output for
          // the bundlers that would consume it; nothing bundles this one again.
          if (viteConfig.build?.minify !== false) {
            outputOptions.minify = true
            outputOptions.comments = false
          }
        }
        return
      }
      if (entrypoint?.type !== "content-script") return

      const output = viteConfig.build?.rollupOptions?.output
      if (!output) return

      for (const outputOptions of Array.isArray(output) ? output : [output]) {
        outputOptions.assetFileNames = (assetInfo) =>
          assetInfo.names.some((name) => name.endsWith(".css"))
            ? `content-scripts/${entrypoint.name}.[ext]`
            : "assets/[name]-[hash].[ext]"
      }
    },
  },
  dev: {
    server: {
      // Prefer 3333 over WXT's default 3000 while still allowing WXT to pick
      // another open port when 3333 is already taken.
      port: 3333,
      strictPort: false,
    },
  },
  vite: (configEnv) => ({
    resolve: {
      // CodeMirror breaks with "Unrecognized extension value in extension set"
      // if the bundle contains more than one copy of these packages (#1782).
      dedupe: [
        "@codemirror/state",
        "@codemirror/view",
        "@codemirror/language",
        "@codemirror/lint",
        "@codemirror/autocomplete",
        "@codemirror/search",
        "@codemirror/commands",
        "@lezer/common",
        // @codemirror/lang-liquid's parser and highlighting share these with the other languages.
        "@lezer/highlight",
        "@lezer/lr",
        ...(useLocalPackages ? LOCAL_PACKAGES_DEDUPE : []),
      ],
    },
    plugins: [
      // Lets the runtime i18next facade (src/utils/i18n) `import` the `src/locales/*.yml`
      // files as JS objects so i18next can bundle them for runtime language switching.
      //
      // This does NOT replace `@wxt-dev/i18n/module` (still registered in `modules` above).
      // That module reads the same .yml files via its own fs-based mechanism — a separate
      // path from this Vite `import` — and is kept ONLY for two build-time jobs it still owns:
      //   1. Emitting `_locales/*/messages.json`, which the browser uses to localize the
      //      manifest `__MSG_extName__` / `__MSG_extDescription__` below. That is chosen by
      //      the browser UI language at load time and is NOT runtime-switchable (platform
      //      constraint), so it stays with @wxt-dev/i18n.
      //   2. Generating the `#i18n` key types (.wxt/i18n/structure.d.ts) that the facade
      //      reuses for autocomplete/type-checking at every `i18n.t('key')` call site.
      // Runtime UI string lookup itself no longer goes through @wxt-dev/i18n.
      ViteYaml(),
      ...(configEnv.mode === "production"
        ? [
            {
              name: "check-api-key-env",
              buildStart() {
                z.object(
                  createExtensionClientEnvSchema(
                    configEnv.mode === "production",
                    shouldSkipEnvValidation,
                  ),
                ).parse(resolveExtensionEnv(process.env))

                const apiKeyVars = Object.keys(process.env)
                  .filter((key) => WXT_API_KEY_PATTERN.test(key))
                  .filter((key) => !ALLOWED_BUNDLED_API_KEYS.has(key))

                if (apiKeyVars.length > 0) {
                  throw new Error(
                    `\n\nFound WXT_*_API_KEY environment variables that may be bundled:\n` +
                      `${apiKeyVars.map((k) => `   - ${k}`).join("\n")}\n\n` +
                      `Please unset these variables before building for production.\n`,
                  )
                }
              },
            },
          ]
        : []),
    ],
  }),
})
