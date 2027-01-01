import { globSync, readFileSync } from "node:fs"
import process from "node:process"
import ViteYaml from "@modyfi/vite-plugin-yaml"
import react from "@vitejs/plugin-react"
import { configDefaults, defineConfig } from "vitest/config"
import { WxtVitest } from "wxt/testing/vitest-plugin"
import { isLocalPackagesEnabled, LOCAL_PACKAGES_DEDUPE } from "./src/env/shared.ts"

// A file asks for a DOM with a `@vitest-environment jsdom` comment. Those run as a
// project of their own, because only they take the setup that makes each a window.
const DOM_TEST_FILES = globSync("src/**/*.{test,spec}.{ts,tsx}")
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => readFileSync(file, "utf8").includes("@vitest-environment jsdom"))

// WxtVitest adds the first one itself, but a project does not get what a plugin adds.
const SETUP_FILES = ["virtual:wxt-setup", "vitest.setup.ts"]

const JSDOM_OPTIONS = { url: "https://neutral-test.example/" }

export default defineConfig({
  // TODO: remove any
  // ViteYaml loads the locale files as the build does, for a test of the real i18n.
  plugins: [WxtVitest() as any, react(), ViteYaml()],
  resolve: {
    // WxtVitest brings wxt.config.ts's aliases but not its `vite` options.
    // Only local packages need deduping here: the CodeMirror tests must still
    // fail when the lockfile splits a package (#1782).
    dedupe: isLocalPackagesEnabled(process.env) ? LOCAL_PACKAGES_DEDUPE : [],
  },
  test: {
    exclude: [...configDefaults.exclude, "**/.claude/**", "**/repos/**"],
    environment: "node",
    environmentOptions: {
      // jsdom defaults to http://localhost:3000/, which built-in site rules
      // keyed on localhost (e.g. sillytavern) silently match — tests written
      // on the default URL would run under that site's semantics instead of
      // the shipped defaults. Pin a neutral host no rule matches; per-file
      // @vitest-environment-options pragmas still override this.
      jsdom: JSDOM_OPTIONS,
    },
    provide: { jsdomOptions: JSDOM_OPTIONS },
    globals: true,
    watch: false,
    // A worker keeps what it loaded for all its files. vitest.setup.ts hands it back clean
    // after each one, and vitest.setup.dom.ts gives each DOM file a window of its own.
    isolate: false,
    // These keep which listeners they hold on the browser. Inlined, they start over with
    // each file's modules instead of outliving the fake browser's reset.
    server: { deps: { inline: [/@wxt-dev\/storage/, /@webext-core\/messaging/] } },
    projects: [
      {
        extends: true,
        test: {
          name: "node",
          exclude: [...configDefaults.exclude, "**/.claude/**", "**/repos/**", ...DOM_TEST_FILES],
          setupFiles: SETUP_FILES,
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          include: DOM_TEST_FILES,
          // The window comes first: the other two, and what they import, read it.
          setupFiles: ["vitest.setup.dom.ts", ...SETUP_FILES],
        },
      },
    ],
    coverage: {
      provider: "istanbul",
      reporter: ["text", "html", "lcov"],
      // include: ['src/**/*.{ts,tsx}'],
      // exclude: ['src/**/*.spec.ts']
    },
  },
})
