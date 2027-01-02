// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { act, render, screen } from "@testing-library/react"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  BLOCK_ATTRIBUTE,
  BLOCK_CONTENT_CLASS,
  CONTENT_WRAPPER_CLASS,
  PARAGRAPH_ATTRIBUTE,
} from "@/utils/constants/dom-labels"
import { flushBatchedOperations } from "../dom/batch-dom"
import { findNearestAncestorBlockNodeAt } from "../dom/find"
import { removeOrShowNodeTranslation } from "../translate/node-manipulation"
import {
  expectNodeLabels,
  expectTranslatedContent,
  expectTranslationWrapper,
  MOCK_ORIGINAL_TEXT,
} from "./utils"

// Test config with fixed bilingual mode - won't change with DEFAULT_CONFIG
const TEST_CONFIG: Config = {
  ...DEFAULT_CONFIG,
  pageTranslation: {
    ...DEFAULT_CONFIG.pageTranslation,
    mode: "bilingual" as const,
  },
}

vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPage: vi.fn<(...args: any[]) => any>(() => Promise.resolve("translation")),
}))

vi.mock("@/utils/host/translate/translate-text", () => ({
  validateTranslationConfigAndToast: vi.fn<(...args: any[]) => any>(() => true),
}))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/config/languages", () => ({
  getDetectedCodeFromStorage: vi.fn<(...args: any[]) => any>(() => Promise.resolve("eng")),
}))

// What a hover-translation trigger does: find the block under the pointer, then translate it.
async function translateAt(point: { x: number; y: number }, config: Config) {
  const block = findNearestAncestorBlockNodeAt(point, config)
  if (block) await removeOrShowNodeTranslation(block, config)
}

// jsdom supports constructable stylesheets, so site-rule CSS is adopted onto the
// document, as in the browser, rather than written into a <style> element.
function adoptedDocumentCss(): string {
  return document.adoptedStyleSheets
    .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
    .join("\n")
}

describe("node translation", () => {
  const originalGetComputedStyle = window.getComputedStyle

  beforeAll(async () => {
    // Mock getLocalConfig to return TEST_CONFIG with bilingual mode
    const { getLocalConfig } = await import("@/utils/config/storage")
    vi.mocked(getLocalConfig).mockResolvedValue(TEST_CONFIG)

    window.getComputedStyle = vi.fn<(...args: any[]) => any>((element) => {
      const originalStyle = originalGetComputedStyle(element)
      if (originalStyle.float === "") {
        Object.defineProperty(originalStyle, "float", {
          value: "none",
          writable: true,
          enumerable: true,
          configurable: true,
        })
      }
      return originalStyle
    })
  })

  afterAll(() => {
    window.getComputedStyle = originalGetComputedStyle
  })
  describe("show translation", () => {
    it("should show the translation when point is over the original text", async () => {
      render(<div data-testid="test-node">{MOCK_ORIGINAL_TEXT}</div>)
      const node = screen.getByTestId("test-node")
      const originalElementFromPoint = Reflect.get(document, "elementFromPoint")
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => node)
      await act(async () => {
        await translateAt({ x: 150, y: 125 }, TEST_CONFIG)
        // Flush batched DOM operations to ensure all changes are applied before assertions
        flushBatchedOperations()
      })

      expectNodeLabels(node, [BLOCK_ATTRIBUTE, PARAGRAPH_ATTRIBUTE])
      const wrapper = expectTranslationWrapper(node, "bilingual")
      expect(wrapper).toBe(node.childNodes[1])
      expectTranslatedContent(wrapper, BLOCK_CONTENT_CLASS)

      document.elementFromPoint = originalElementFromPoint
    })

    it("applies site-rule CSS while a node translation is visible", async () => {
      const config = structuredClone(TEST_CONFIG)
      config.siteRules = {
        disabledBuiltInRules: [],
        userRules: [
          {
            id: "node-translation-layout",
            matches: window.location.hostname,
            injectedCss: ".clamped-title { max-height: none !important; }",
          },
        ],
      }

      render(<div data-testid="test-node">{MOCK_ORIGINAL_TEXT}</div>)
      const node = screen.getByTestId("test-node")
      const originalElementFromPoint = Reflect.get(document, "elementFromPoint")
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => node)

      await act(async () => {
        await translateAt({ x: 150, y: 125 }, config)
        flushBatchedOperations()
      })

      expect(adoptedDocumentCss()).toContain(".clamped-title")

      const wrapper = node.querySelector(`.${CONTENT_WRAPPER_CLASS}`)
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => wrapper as Element)
      await act(async () => {
        await translateAt({ x: 150, y: 125 }, config)
        flushBatchedOperations()
      })

      expect(adoptedDocumentCss()).not.toContain(".clamped-title")
      document.elementFromPoint = originalElementFromPoint
    })

    it("removes stale site-rule CSS when the current rule has no CSS", async () => {
      const configWithCSS = structuredClone(TEST_CONFIG)
      configWithCSS.siteRules = {
        disabledBuiltInRules: [],
        userRules: [
          {
            id: "node-translation-layout",
            matches: window.location.hostname,
            injectedCss: ".clamped-title { max-height: none !important; }",
          },
        ],
      }
      const configWithoutCSS = structuredClone(TEST_CONFIG)
      configWithoutCSS.siteRules = {
        disabledBuiltInRules: [],
        userRules: [],
      }

      render(<div data-testid="test-node">{MOCK_ORIGINAL_TEXT}</div>)
      const node = screen.getByTestId("test-node")
      const originalElementFromPoint = Reflect.get(document, "elementFromPoint")
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => node)

      await act(async () => {
        await translateAt({ x: 150, y: 125 }, configWithCSS)
        flushBatchedOperations()
      })

      expect(adoptedDocumentCss()).toContain(".clamped-title")

      const wrapper = node.querySelector(`.${CONTENT_WRAPPER_CLASS}`)
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => wrapper as Element)
      await act(async () => {
        await translateAt({ x: 150, y: 125 }, configWithoutCSS)
        flushBatchedOperations()
      })

      expect(adoptedDocumentCss()).not.toContain(".clamped-title")
      document.elementFromPoint = originalElementFromPoint
    })
  })
  describe("a block with text beside its paragraphs", () => {
    it.each(["bilingual", "translationOnly"] as const)(
      "translates and shows again only the piece of text meant, in %s mode",
      async (mode) => {
        const config: Config = {
          ...TEST_CONFIG,
          pageTranslation: { ...TEST_CONFIG.pageTranslation, mode },
        }
        render(
          <div data-testid="test-node">
            Loose start.<p>First paragraph.</p>Loose <b>middle</b>.<p>Last paragraph.</p>
          </div>,
        )
        const node = screen.getByTestId("test-node")
        const html = node.textContent
        const middle = screen.getByText("middle").firstChild!
        const translate = (only: Node) =>
          act(async () => {
            await removeOrShowNodeTranslation(node, config, only)
            flushBatchedOperations()
          })

        await translate(middle)
        const translated = {
          bilingual: "Loose start.First paragraph.Loose middle.translationLast paragraph.",
          translationOnly: "Loose start.First paragraph.translationLast paragraph.",
        }
        expect(node.textContent).toBe(translated[mode])

        await translate(
          node.querySelector(`.${CONTENT_WRAPPER_CLASS}`) ??
            node.querySelectorAll("p")[0]!.nextSibling!,
        )
        expect(node.textContent).toBe(html)
      },
    )
  })

  describe("hide translation", () => {
    it("should hide the translation when point is over the translation content node", async () => {
      render(<div data-testid="test-node">{MOCK_ORIGINAL_TEXT}</div>)
      const node = screen.getByTestId("test-node")

      const originalElementFromPoint = Reflect.get(document, "elementFromPoint")
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => node)
      await act(async () => {
        await translateAt({ x: 150, y: 125 }, TEST_CONFIG)
        flushBatchedOperations()
      })

      const translatedContent = node.querySelector(`.${BLOCK_CONTENT_CLASS}`)
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => translatedContent as Element)
      await act(async () => {
        await translateAt({ x: 150, y: 125 }, TEST_CONFIG)
        flushBatchedOperations()
      })

      expect(node.querySelector(`.${CONTENT_WRAPPER_CLASS}`)).toBeFalsy()
      expect(node.textContent?.trim()).toBe(MOCK_ORIGINAL_TEXT)

      document.elementFromPoint = originalElementFromPoint
    })
    it("should hide the translation when point is over the translation wrapper", async () => {
      render(<div data-testid="test-node">{MOCK_ORIGINAL_TEXT}</div>)
      const node = screen.getByTestId("test-node")
      const originalElementFromPoint = Reflect.get(document, "elementFromPoint")
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => node)
      await act(async () => {
        await translateAt({ x: 150, y: 125 }, TEST_CONFIG)
        flushBatchedOperations()
      })
      const wrapper = node.querySelector(`.${CONTENT_WRAPPER_CLASS}`)
      document.elementFromPoint = vi.fn<(...args: any[]) => any>(() => wrapper as Element)
      await act(async () => {
        await translateAt({ x: 150, y: 125 }, TEST_CONFIG)
        flushBatchedOperations()
      })

      expect(node.querySelector(`.${CONTENT_WRAPPER_CLASS}`)).toBeFalsy()
      expect(node.textContent?.trim()).toBe(MOCK_ORIGINAL_TEXT)

      document.elementFromPoint = originalElementFromPoint
    })
  })
})
