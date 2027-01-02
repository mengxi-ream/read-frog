// @vitest-environment jsdom
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ShadowHostBuilder } from "@/utils/react-shadow-host/shadow-host-builder"
import { insertShadowRootUIWrapperInto } from "@/utils/shadow-root"

const mocks = vi.hoisted(() => ({ uiLocale: "en" }))

vi.mock("@/utils/i18n", () => ({ getUiLocale: () => mocks.uiLocale }))

const WRAPPERS = {
  insertShadowRootUIWrapperInto(root: ShadowRoot) {
    const container = document.createElement("div")
    root.append(container)
    return insertShadowRootUIWrapperInto(container, root.host as HTMLElement)
  },
  ShadowHostBuilder: (root: ShadowRoot) => new ShadowHostBuilder(root).build(),
}

const SRC = path.resolve("src")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(full)
    return /\.tsx?$/.test(entry.name) ? [full] : []
  })
}

describe("the direction of our interface in a page", () => {
  afterEach(() => {
    mocks.uiLocale = "en"
    document.body.replaceChildren()
    document.documentElement.removeAttribute("dir")
  })

  it.each(Object.entries(WRAPPERS))(
    "is that of the interface's language, not the page's: %s",
    (_, wrap) => {
      document.documentElement.dir = "rtl"
      const open = () => {
        const host = document.createElement("div")
        document.body.append(host)
        return wrap(host.attachShadow({ mode: "open" })).dir
      }

      expect(open()).toBe("ltr")
      mocks.uiLocale = "ar"
      expect(open()).toBe("rtl")
    },
  )

  // A shadow root takes its direction from the page it is in, so that on an Arabic page all in it
  // comes out mirrored. Both wrappers above see to that; a root without one goes here, with why
  // it needs none.
  it("is set by one of the two in every shadow root we make", () => {
    const WITHOUT = [
      // Each word's gloss has a direction of its own.
      "utils/annotate/layer.ts",
      // An outline, with no text.
      "entrypoints/content-runtime/host/translation-control/node-translation-preview.ts",
      // A page of ours in a frame.
      "entrypoints/content-runtime/side/extension-frame.ts",
      // Every root it makes is kept left to right by its host. Lettering is drawn on a canvas; the
      // rest is interface text, the bar of a page and all that picture translation opens. That
      // needs a direction once one of our languages runs from right to left.
      "entrypoints/content-runtime/side/manga/overlay.ts",
    ]
    const found = sourceFiles(SRC).filter((file) => {
      const source = readFileSync(file, "utf8")
      return (
        /\battachShadow\(|\bcreateShadowRootUi(?:<[^>]*>)?\(/.test(source) &&
        !/\bnew ShadowHostBuilder\(|\binsertShadowRootUIWrapperInto\(/.test(source)
      )
    })

    expect(found.map((file) => path.relative(SRC, file)).sort()).toEqual(WITHOUT.sort())
  })
})
