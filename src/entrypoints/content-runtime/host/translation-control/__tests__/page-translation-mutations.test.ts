// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@/utils/constants/provider-ids"
import { GIANT_SPLIT_STRANDED_TEXT_MAX_UNITS } from "@/utils/constants/translate"
import {
  collectSourceTextExcludingWrappers,
  collectTranslationOnlyRunText,
  getBilingualTranslationStateForSource,
  getTranslationOnlyAnchorState,
  isVirtualParagraphGroupCurrent,
  markExtensionDrivenCharacterData,
  markExtensionDrivenNodeRemoval,
  markVirtualParagraphGroupInserted,
  registerBilingualTranslationState,
  registerTranslationOnlyAnchorState,
  registerVirtualParagraphGroup,
  unregisterBilingualTranslationState,
  unregisterTranslationOnlyAnchorState,
  unregisterVirtualParagraphGroup,
  type BilingualTranslationState,
  type VirtualParagraphGroup,
} from "@/utils/host/translate/core/translation-state"
import { reportPageTranslationRequestFailed } from "@/utils/host/translate/translation-session"
import { PageTranslationManager } from "../page-translation"

const {
  mockDeepQueryTopLevelSelector,
  mockGetDetectedCodeFromStorage,
  mockGetRandomUUID,
  mockGetLocalConfig,
  mockGetOrCreateWebPageContext,
  mockHasNoWalkAncestor,
  mockIsDontWalkIntoAndDontTranslateAsChildElement,
  mockIsDontWalkIntoButTranslateAsChildElement,
  mockPromptForBuiltInAiRefusal,
  mockRemoveAllTranslatedWrapperNodes,
  mockSendMessage,
  mockTranslateTextForPageTitle,
  mockTranslateNodes,
  mockTranslateNodesBilingualMode,
  mockTranslateWalkedElement,
  mockValidateTranslationConfigAndToast,
  mockWalkAndLabelElement,
  mockWalkAndLabelElementChunked,
} = vi.hoisted(() => ({
  mockPromptForBuiltInAiRefusal: vi.fn<(...args: any[]) => any>(),
  mockGetDetectedCodeFromStorage: vi.fn<(...args: any[]) => any>(),
  mockGetRandomUUID: vi.fn<(...args: any[]) => any>(),
  mockGetLocalConfig: vi.fn<(...args: any[]) => any>(),
  mockGetOrCreateWebPageContext: vi.fn<(...args: any[]) => any>(),
  mockDeepQueryTopLevelSelector: vi.fn<(...args: any[]) => any>(),
  mockHasNoWalkAncestor: vi.fn<(...args: any[]) => any>(),
  mockIsDontWalkIntoAndDontTranslateAsChildElement: vi.fn<(...args: any[]) => any>(),
  mockIsDontWalkIntoButTranslateAsChildElement: vi.fn<(...args: any[]) => any>(),
  mockWalkAndLabelElement: vi.fn<(...args: any[]) => any>(),
  mockWalkAndLabelElementChunked: vi.fn<(...args: any[]) => any>(),
  mockRemoveAllTranslatedWrapperNodes: vi.fn<(...args: any[]) => any>(),
  mockTranslateWalkedElement: vi.fn<(...args: any[]) => any>(),
  mockTranslateTextForPageTitle: vi.fn<(...args: any[]) => any>(),
  mockTranslateNodes: vi.fn<(...args: any[]) => any>(),
  mockTranslateNodesBilingualMode: vi.fn<(...args: any[]) => any>(),
  mockValidateTranslationConfigAndToast: vi.fn<(...args: any[]) => any>(),
  mockSendMessage: vi.fn<(...args: any[]) => any>(),
}))

vi.mock("@/utils/config/languages", () => ({
  getDetectedCodeFromStorage: mockGetDetectedCodeFromStorage,
}))

vi.mock("@/utils/config/storage", () => ({
  getLocalConfig: mockGetLocalConfig,
}))

vi.mock("@/utils/content-runtime/built-in-ai-prompt", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/content-runtime/built-in-ai-prompt")>()),
  promptForBuiltInAiRefusal: mockPromptForBuiltInAiRefusal,
}))

vi.mock("@/utils/crypto-polyfill", () => ({
  getRandomUUID: mockGetRandomUUID,
}))

vi.mock("@/utils/host/dom/filter", () => ({
  hasNoWalkAncestor: mockHasNoWalkAncestor,
  isDontWalkIntoAndDontTranslateAsChildElement: mockIsDontWalkIntoAndDontTranslateAsChildElement,
  isDontWalkIntoButTranslateAsChildElement: mockIsDontWalkIntoButTranslateAsChildElement,
  isWalkBlockedElement: (element: HTMLElement, config: unknown) =>
    mockIsDontWalkIntoButTranslateAsChildElement(element, config) ||
    mockIsDontWalkIntoAndDontTranslateAsChildElement(element, config),
  isHTMLElement: (node: unknown) => node instanceof HTMLElement,
  isTextNode: (node: unknown) => node instanceof Text,
  isTranslatedWrapperNode: (node: unknown) =>
    node instanceof HTMLElement && node.classList.contains("read-frog-translated-content-wrapper"),
}))

vi.mock("@/utils/host/dom/find", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/host/dom/find")>()),
  deepQueryTopLevelSelector: mockDeepQueryTopLevelSelector,
}))

// The labeling walk is mocked, but canSplitGiantWithoutStrandingOwnText is
// kept real: it is the behavior under test in the giant-split cases below.
vi.mock("@/utils/host/dom/traversal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/host/dom/traversal")>()),
  walkAndLabelElement: mockWalkAndLabelElement,
  walkAndLabelElementChunked: mockWalkAndLabelElementChunked,
}))

vi.mock("@/utils/host/translate/node-manipulation", () => ({
  removeAllTranslatedWrapperNodes: mockRemoveAllTranslatedWrapperNodes,
  translateNodes: mockTranslateNodes,
  translateNodesBilingualMode: mockTranslateNodesBilingualMode,
  translateWalkedElement: mockTranslateWalkedElement,
}))

vi.mock("@/utils/host/translate/translate-text", () => ({
  validateTranslationConfigAndToast: mockValidateTranslationConfigAndToast,
}))

vi.mock("@/utils/host/translate/translate-variants", () => ({
  translateTextForPageTitle: mockTranslateTextForPageTitle,
}))

vi.mock("@/utils/host/translate/webpage-context", () => ({
  getOrCreateWebPageContext: mockGetOrCreateWebPageContext,
}))

vi.mock("@/utils/message", () => ({
  sendMessage: mockSendMessage,
}))

// So a session can start on Built-in AI without its status.
vi.mock("@/utils/providers/provider-ref", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/providers/provider-ref")>()),
  checkProviderAvailability: vi.fn<(...args: any[]) => any>(async (provider: unknown) => ({
    available: true,
    providerRef: { kind: "local", config: provider },
  })),
}))

/** A refusal holds changed paragraphs only while the page is on Built-in AI. */
function onBuiltInAi(config: typeof DEFAULT_CONFIG = DEFAULT_CONFIG): typeof DEFAULT_CONFIG {
  return {
    ...config,
    pageTranslation: { ...config.pageTranslation, providerId: DEFAULT_BUILT_IN_AI_PROVIDER_ID },
  }
}

const intersectionObservers: MockIntersectionObserver[] = []

class MockIntersectionObserver {
  observe = vi.fn<(...args: any[]) => any>((target: Element) => {
    this.targets.add(target)
  })

  unobserve = vi.fn<(...args: any[]) => any>((target: Element) => {
    this.targets.delete(target)
  })

  disconnect = vi.fn<(...args: any[]) => any>(() => {
    this.targets.clear()
  })

  private readonly targets = new Set<Element>()

  constructor(
    private readonly callback: IntersectionObserverCallback,
    _options?: IntersectionObserverInit,
  ) {
    intersectionObservers.push(this)
  }

  async triggerIntersect(target: Element): Promise<void> {
    await this.triggerIntersectAll([target])
  }

  /** Deliver several intersections in one callback batch, as the browser does. */
  async triggerIntersectAll(targets: Element[]): Promise<void> {
    this.callback(
      targets.map((target) => ({ isIntersecting: true, target }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    )
  }
}

async function flushDomUpdates(): Promise<void> {
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await Promise.resolve()
}

/**
 * jsdom has no layout: every element reports an empty rect list, which is
 * exactly how a `display: contents` element looks in a real browser. Give an
 * element a box so it reads as rendered.
 */
function giveBox(element: Element, rect: Partial<DOMRect> = {}): void {
  const box = {
    top: 0,
    bottom: 20,
    left: 0,
    right: 100,
    width: 100,
    height: 20,
    ...rect,
  } as DOMRect
  element.getClientRects = () => [box] as unknown as DOMRectList
  element.getBoundingClientRect = () => box
}

function deepQueryTopLevelSelectorImpl(
  root: Document | ShadowRoot | HTMLElement,
  selectorFn: (element: HTMLElement) => boolean,
): HTMLElement[] {
  if (root instanceof Document) {
    return root.body ? deepQueryTopLevelSelectorImpl(root.body, selectorFn) : []
  }

  if (root instanceof HTMLElement && selectorFn(root)) {
    return [root]
  }

  const result: HTMLElement[] = []

  if (root instanceof HTMLElement && root.shadowRoot) {
    result.push(...deepQueryTopLevelSelectorImpl(root.shadowRoot, selectorFn))
  }

  for (const child of root.children) {
    if (child instanceof HTMLElement) {
      result.push(...deepQueryTopLevelSelectorImpl(child, selectorFn))
    }
  }

  return result
}

const MOCK_BLOCK_TAGS = new Set(["P", "DIV", "BR", "UL", "LI", "SECTION", "ARTICLE", "BODY"])

function isBlockedForTraversal(element: HTMLElement): boolean {
  return (
    Boolean(element.hidden) ||
    element.matches("[data-site-rule-blocked][aria-hidden='true']") ||
    element.classList.contains("closed")
  )
}

function walkAndLabelVisibleParagraphs(
  element: HTMLElement,
  walkId: string,
  onBlockedElement?: (blocked: HTMLElement) => void,
) {
  if (
    mockIsDontWalkIntoButTranslateAsChildElement(element, DEFAULT_CONFIG) ||
    mockIsDontWalkIntoAndDontTranslateAsChildElement(element, DEFAULT_CONFIG)
  ) {
    onBlockedElement?.(element)
    return {
      forceBlock: false,
      isInlineNode: false,
    }
  }

  element.setAttribute("data-read-frog-walked", walkId)

  // Like the real labeling walk, one call traverses nested shadow trees too.
  for (const child of [...element.children, ...(element.shadowRoot?.children ?? [])]) {
    if (child instanceof HTMLElement) {
      walkAndLabelVisibleParagraphs(child, walkId, onBlockedElement)
    }
  }

  // Mirror the real rule (traversal.ts walkNode): ANY element with a non-blank
  // direct Text child is labelled, inline ones included -- that is exactly how
  // #2185's inline decorator got promoted to a unit. Labelling only <p> here
  // would make every inline-promotion assertion pass vacuously.
  const hasDirectText = [...element.childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
  )
  if ((element.tagName === "P" || hasDirectText) && element.textContent?.trim()) {
    element.setAttribute("data-read-frog-paragraph", "")
  }

  // The real walker labels block-level elements too, and the stranded-text
  // guard reads that label to tell a re-segmentable container from one that
  // would collapse into a single request. Without this the guard could never
  // fire under the mock.
  if (MOCK_BLOCK_TAGS.has(element.tagName)) {
    element.setAttribute("data-read-frog-block-node", "")
  }

  return {
    forceBlock: false,
    isInlineNode: false,
  }
}

describe("pageTranslationManager mutation re-walk", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    intersectionObservers.length = 0

    document.head.innerHTML = ""
    document.body.innerHTML = ""
    document.title = ""

    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver)

    mockGetDetectedCodeFromStorage.mockResolvedValue("eng")
    mockGetRandomUUID.mockReset().mockReturnValue("walk-id")
    mockGetLocalConfig.mockResolvedValue(DEFAULT_CONFIG)
    mockGetOrCreateWebPageContext.mockResolvedValue({
      url: window.location.href,
      webTitle: "",
      webContent: "",
    })
    mockHasNoWalkAncestor.mockReturnValue(false)
    mockIsDontWalkIntoButTranslateAsChildElement.mockReturnValue(false)
    mockIsDontWalkIntoAndDontTranslateAsChildElement.mockImplementation((element: HTMLElement) =>
      isBlockedForTraversal(element),
    )
    mockDeepQueryTopLevelSelector.mockImplementation(deepQueryTopLevelSelectorImpl)
    mockWalkAndLabelElement.mockImplementation(
      (
        element: HTMLElement,
        walkId: string,
        _config: unknown,
        callbacks?: { onBlockedElement?: (blocked: HTMLElement) => void },
      ) => walkAndLabelVisibleParagraphs(element, walkId, callbacks?.onBlockedElement),
    )
    mockWalkAndLabelElementChunked.mockImplementation(
      async (
        element: HTMLElement,
        walkId: string,
        _config: unknown,
        options?: { onBlockedElement?: (blocked: HTMLElement) => void },
      ) => walkAndLabelVisibleParagraphs(element, walkId, options?.onBlockedElement),
    )
    mockTranslateTextForPageTitle.mockResolvedValue("")
    mockTranslateNodesBilingualMode.mockReset().mockResolvedValue(undefined)
    mockValidateTranslationConfigAndToast.mockReturnValue(true)
    mockSendMessage.mockResolvedValue(undefined)
    mockPromptForBuiltInAiRefusal.mockResolvedValue(true)
  })

  it("observes pre-existing reader content mounted beside the body", async () => {
    const readerRoot = document.createElement("sr-read")
    readerRoot.innerHTML = `
      <sr-rd-content>
        <p id="reader-paragraph">Reader mode content</p>
      </sr-rd-content>
    `
    document.documentElement.append(readerRoot)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const observer = intersectionObservers[0]
      const readerParagraph = document.getElementById("reader-paragraph") as HTMLElement

      expect(observer!.observe).toHaveBeenCalledWith(readerParagraph)

      await observer!.triggerIntersect(readerParagraph)
      await flushDomUpdates()

      expect(mockTranslateWalkedElement).toHaveBeenCalledWith(
        readerParagraph,
        "walk-id",
        DEFAULT_CONFIG,
        false,
        expect.anything(),
        expect.anything(),
      )
    } finally {
      if (manager.isActive) manager.stop()
      readerRoot.remove()
    }
  })

  // A `display: contents` unit has no box, so observing it directly never
  // fires and the unit never translates (Telegram web wraps every message in
  // one). In these tests the unit is left box-less and its surroundings get boxes.
  it("gates display: contents units on the box their content is laid out in", async () => {
    document.body.innerHTML = `
      <div id="plain-bubble"><div id="plain">Thanks, I will test it this afternoon.</div></div>
      <div id="rich-bubble"><div id="rich">Hey there, <b id="bold">welcome</b> to the team!</div></div>
    `
    const plainBubble = document.getElementById("plain-bubble") as HTMLElement
    const richBubble = document.getElementById("rich-bubble") as HTMLElement
    const plain = document.getElementById("plain") as HTMLElement
    const rich = document.getElementById("rich") as HTMLElement
    const bold = document.getElementById("bold") as HTMLElement
    giveBox(plainBubble)
    giveBox(richBubble)
    giveBox(bold)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const [unitObserver, boxObserver] = intersectionObservers
      expect(unitObserver!.observe).not.toHaveBeenCalledWith(plain)
      expect(unitObserver!.observe).not.toHaveBeenCalledWith(rich)
      // Plain text has no box of its own; the bubble it is laid out in covers it.
      expect(boxObserver!.observe).toHaveBeenCalledWith(plainBubble)
      expect(boxObserver!.observe).toHaveBeenCalledWith(richBubble)

      await boxObserver!.triggerIntersectAll([plainBubble, richBubble])
      await flushDomUpdates()
      // A box that intersects again has nothing left to hand over.
      await boxObserver!.triggerIntersect(richBubble)
      await flushDomUpdates()

      const translated = mockTranslateWalkedElement.mock.calls.map((call) => call[0])
      expect(translated).toEqual([plain, rich])
      expect(mockTranslateWalkedElement).toHaveBeenCalledWith(
        plain,
        "walk-id",
        DEFAULT_CONFIG,
        false,
        expect.anything(),
        expect.anything(),
      )
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  // A walkHiddenSelectors rule labels closed menus up front. Their units are
  // box-less only until the site shows them, so gating them on the visible
  // menu item like a display: contents unit would translate every closed menu
  // as soon as the header scrolls into view.
  it("observes a unit in a closed menu directly instead of gating it on the menu item", async () => {
    document.body.innerHTML = `
      <section id="menu-item"><div style="display: none"><p id="entry">Down jackets</p></div></section>
    `
    const menuItem = document.getElementById("menu-item") as HTMLElement
    const entry = document.getElementById("entry") as HTMLElement
    giveBox(menuItem)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const [unitObserver, boxObserver] = intersectionObservers
      expect(unitObserver!.observe).toHaveBeenCalledWith(entry)
      expect(boxObserver).toBeUndefined()
      expect(mockTranslateWalkedElement).not.toHaveBeenCalled()

      // The site opens the menu.
      await unitObserver!.triggerIntersect(entry)
      await flushDomUpdates()

      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toEqual([entry])
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  // Opening the menu never gives a display: contents unit a box of its own, so
  // observed directly it would never translate.
  it("still gates a display: contents unit in a closed menu on a box", async () => {
    document.body.innerHTML = `
      <section id="menu-item"><div style="display: none"><div id="entry" style="display: contents">Down jackets</div></div></section>
    `
    const menuItem = document.getElementById("menu-item") as HTMLElement
    const entry = document.getElementById("entry") as HTMLElement
    giveBox(menuItem)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const [unitObserver, boxObserver] = intersectionObservers
      expect(unitObserver!.observe).not.toHaveBeenCalledWith(entry)
      expect(boxObserver!.observe).toHaveBeenCalledWith(menuItem)

      await boxObserver!.triggerIntersect(menuItem)
      await flushDomUpdates()

      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toEqual([entry])
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("gates a display: contents unit on its own boxes when its layout box is too tall", async () => {
    // The column holds the whole page, so its intersection says nothing about
    // where this message is. The message's inline boxes do.
    document.body.innerHTML = `<section id="column"><div id="message">Hey there, <b id="first">welcome</b> to the <i id="second">community</i>!</div></section>`
    const column = document.getElementById("column") as HTMLElement
    const message = document.getElementById("message") as HTMLElement
    const first = document.getElementById("first") as HTMLElement
    const second = document.getElementById("second") as HTMLElement
    giveBox(column, { bottom: 100_000, height: 100_000 })
    giveBox(first)
    giveBox(second)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const boxObserver = intersectionObservers[1]
      expect(boxObserver!.observe).not.toHaveBeenCalledWith(column)
      expect(boxObserver!.observe).toHaveBeenCalledWith(first)
      expect(boxObserver!.observe).toHaveBeenCalledWith(second)

      // Boxes on one line usually intersect in the same batch.
      await boxObserver!.triggerIntersectAll([first, second])
      await flushDomUpdates()

      expect(mockTranslateWalkedElement).toHaveBeenCalledTimes(1)
      expect(mockTranslateWalkedElement.mock.calls[0]![0]).toBe(message)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("still translates a display: contents unit after a box inside it is re-walked as a unit of its own", async () => {
    document.body.innerHTML = `<div id="bubble"><div id="message">Hey there, <b id="first">welcome</b>!</div></div>`
    const bubble = document.getElementById("bubble") as HTMLElement
    const message = document.getElementById("message") as HTMLElement
    const first = document.getElementById("first") as HTMLElement
    giveBox(bubble)
    giveBox(first)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const [unitObserver, boxObserver] = intersectionObservers
      expect(boxObserver!.observe).toHaveBeenCalledWith(bubble)

      // Re-inserting a box before it was ever seen makes the mutation walk
      // register it as a unit too. That must not take the message's gate away.
      message.append(first)
      await flushDomUpdates()
      expect(unitObserver!.observe).toHaveBeenCalledWith(first)

      await unitObserver!.triggerIntersect(first)
      await boxObserver!.triggerIntersect(bubble)
      await flushDomUpdates()

      const translated = mockTranslateWalkedElement.mock.calls.map((call) => call[0])
      expect(translated).toContain(first)
      expect(translated).toContain(message)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("translates the display: contents unit the site rebuilt, not the one it removed", async () => {
    document.body.innerHTML = `<div id="bubble"><div id="old">Old <b id="first">welcome</b></div></div>`
    const bubble = document.getElementById("bubble") as HTMLElement
    const oldMessage = document.getElementById("old") as HTMLElement
    const first = document.getElementById("first") as HTMLElement
    giveBox(bubble)
    giveBox(first)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()
      const boxObserver = intersectionObservers[1]

      // The site rebuilds the message around the same box before it is seen.
      const newMessage = document.createElement("div")
      newMessage.append("New ", first)
      oldMessage.replaceWith(newMessage)
      await flushDomUpdates()

      await boxObserver!.triggerIntersect(bubble)
      await flushDomUpdates()

      const translated = mockTranslateWalkedElement.mock.calls.map((call) => call[0])
      expect(translated).toContain(newMessage)
      expect(translated).not.toContain(oldMessage)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("gates a plain-text display: contents unit at the top of a shadow root on its host", async () => {
    document.body.innerHTML = `<div id="host"></div>`
    const host = document.getElementById("host") as HTMLElement
    host.attachShadow({
      mode: "open",
    }).innerHTML = `<div id="message">Plain text inside a shadow root</div>`
    const message = host.shadowRoot!.getElementById("message") as HTMLElement
    giveBox(host)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      // parentElement stops at the shadow root; the text is laid out in the host.
      const boxObserver = intersectionObservers[1]
      expect(boxObserver!.observe).toHaveBeenCalledWith(host)

      await boxObserver!.triggerIntersect(host)
      await flushDomUpdates()

      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toEqual([message])
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("does not gate display: contents units on a scrolling list whose content is too tall", async () => {
    // The list's own box is a 400px viewport over 10,000px of history. Taking
    // every unit in it on its first intersection would enqueue the history at
    // once, so each unit falls back to its own boxes (or direct observation).
    document.body.innerHTML = `
      <div id="list">
        <div id="plain">An older message in plain text</div>
        <div id="rich">A newer message with <b id="bold">formatting</b></div>
      </div>
    `
    const list = document.getElementById("list") as HTMLElement
    const plain = document.getElementById("plain") as HTMLElement
    const rich = document.getElementById("rich") as HTMLElement
    const bold = document.getElementById("bold") as HTMLElement
    giveBox(list, { bottom: 400, height: 400 })
    Object.defineProperty(list, "scrollHeight", { value: 10_000 })
    giveBox(bold)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const [unitObserver, boxObserver] = intersectionObservers
      expect(boxObserver!.observe).not.toHaveBeenCalledWith(list)
      expect(boxObserver!.observe).toHaveBeenCalledWith(bold)
      expect(unitObserver!.observe).toHaveBeenCalledWith(plain)

      await boxObserver!.triggerIntersect(bold)
      await flushDomUpdates()

      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toEqual([rich])
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("falls back to a box inside a display: contents shadow host when the layout box is too tall", async () => {
    document.body.innerHTML = `<section id="column"><div id="message">Hello <span id="chip"></span></div></section>`
    const message = document.getElementById("message") as HTMLElement
    const chip = document.getElementById("chip") as HTMLElement
    // The chip is box-less too; what it renders lives in its shadow tree.
    chip.attachShadow({ mode: "open" }).innerHTML = `<b id="inner">world</b>`
    const inner = chip.shadowRoot!.getElementById("inner") as HTMLElement
    giveBox(document.getElementById("column")!, { bottom: 100_000, height: 100_000 })
    giveBox(inner)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const boxObserver = intersectionObservers[1]
      expect(boxObserver!.observe).toHaveBeenCalledWith(inner)

      await boxObserver!.triggerIntersect(inner)
      await flushDomUpdates()

      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toContain(message)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("takes every pending unit laid out in a shared box, nested ones included", async () => {
    // The inner unit sits at the top of a shadow root inside the outer one, so
    // both are top-level units, and both are laid out in the same bubble.
    document.body.innerHTML = `<div id="bubble"><div id="outer">Outer text <span id="host"></span></div></div>`
    const bubble = document.getElementById("bubble") as HTMLElement
    const outer = document.getElementById("outer") as HTMLElement
    const host = document.getElementById("host") as HTMLElement
    host.attachShadow({ mode: "open" }).innerHTML = `<div id="nested">Nested text</div>`
    const nested = host.shadowRoot!.getElementById("nested") as HTMLElement
    giveBox(bubble)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const boxObserver = intersectionObservers[1]
      expect(boxObserver!.observe).toHaveBeenCalledWith(bubble)

      await boxObserver!.triggerIntersect(bubble)
      await flushDomUpdates()

      const translated = mockTranslateWalkedElement.mock.calls.map((call) => call[0])
      expect(translated).toContain(outer)
      expect(translated).toContain(nested)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("stops gating a unit on its old box once it gains a box of its own and is re-walked", async () => {
    document.body.innerHTML = `<div id="bubble"><div id="message">A message that will get its own box</div></div>`
    const bubble = document.getElementById("bubble") as HTMLElement
    const message = document.getElementById("message") as HTMLElement
    giveBox(bubble)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()
      const [unitObserver, boxObserver] = intersectionObservers
      expect(boxObserver!.observe).toHaveBeenCalledWith(bubble)

      // The site switches it to display: block and puts it back.
      giveBox(message)
      bubble.append(message)
      await flushDomUpdates()
      expect(unitObserver!.observe).toHaveBeenCalledWith(message)

      // Its old gate and its own box fire in the same rendering update.
      await boxObserver!.triggerIntersect(bubble)
      await unitObserver!.triggerIntersect(message)
      await flushDomUpdates()

      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toEqual([message])
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("counts a scrolling list inside a box-less unit when deciding whether to split it", async () => {
    // The list shows 300px but holds 20,000px of history. Measured by its box
    // alone, the unit would pass as short and translate whole.
    document.body.innerHTML = `<div id="wrapper"><div id="list"><p id="first">First paragraph</p><p id="last">Last paragraph</p></div></div>`
    const wrapper = document.getElementById("wrapper") as HTMLElement
    const list = document.getElementById("list") as HTMLElement
    const first = document.getElementById("first") as HTMLElement
    const last = document.getElementById("last") as HTMLElement
    // The mock walk labels by direct text only; the real one labels this too.
    wrapper.setAttribute("data-read-frog-paragraph", "")
    giveBox(list, { bottom: 300, height: 300 })
    Object.defineProperty(list, "scrollHeight", { value: 20_000 })
    giveBox(first)
    giveBox(last)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const observed = intersectionObservers[0]!.observe.mock.calls.map((call) => call[0])
      expect(observed).toContain(first)
      expect(observed).toContain(last)
      expect(observed).not.toContain(wrapper)
      // Split, so nothing was left to gate through its boxes.
      expect(intersectionObservers).toHaveLength(1)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("gives each unit its own gate when its layout box grew past the cap before intersecting", async () => {
    document.body.innerHTML = `
      <div id="list">
        <div id="first">First message with <b id="first-box">formatting</b></div>
        <div id="second">Second message with <b id="second-box">formatting</b></div>
      </div>
    `
    const list = document.getElementById("list") as HTMLElement
    const second = document.getElementById("second") as HTMLElement
    const firstBox = document.getElementById("first-box") as HTMLElement
    const secondBox = document.getElementById("second-box") as HTMLElement
    let listContentHeight = 400
    giveBox(list, { bottom: 400, height: 400 })
    Object.defineProperty(list, "scrollHeight", { get: () => listContentHeight })
    giveBox(firstBox)
    giveBox(secondBox)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()
      const boxObserver = intersectionObservers[1]
      expect(boxObserver!.observe).toHaveBeenCalledWith(list)

      // History loads in while the list is off-screen.
      listContentHeight = 50_000
      await boxObserver!.triggerIntersect(list)
      await flushDomUpdates()
      expect(mockTranslateWalkedElement).not.toHaveBeenCalled()
      expect(boxObserver!.observe).toHaveBeenCalledWith(firstBox)
      expect(boxObserver!.observe).toHaveBeenCalledWith(secondBox)

      await boxObserver!.triggerIntersect(secondBox)
      await flushDomUpdates()
      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toEqual([second])
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("stops watching the gates of a pending unit that is removed whole", async () => {
    document.body.innerHTML = `<section id="column"><div id="message">Hello <b id="inner">world</b></div></section>`
    const message = document.getElementById("message") as HTMLElement
    const inner = document.getElementById("inner") as HTMLElement
    giveBox(document.getElementById("column")!, { bottom: 100_000, height: 100_000 })
    giveBox(inner)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()
      const boxObserver = intersectionObservers[1]
      expect(boxObserver!.observe).toHaveBeenCalledWith(inner)

      // Virtualization drops the whole message; the record's target is the column.
      message.remove()
      await flushDomUpdates()
      expect(boxObserver!.unobserve).toHaveBeenCalledWith(inner)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("does not gate display: contents units on a row that scrolls far sideways", async () => {
    // 100px tall and 400px wide, over 50,000px of cards to scroll through.
    document.body.innerHTML = `
      <div id="row">
        <div id="first">First card with <b id="first-box">formatting</b></div>
        <div id="second">Second card with <b id="second-box">formatting</b></div>
      </div>
    `
    const row = document.getElementById("row") as HTMLElement
    const second = document.getElementById("second") as HTMLElement
    const firstBox = document.getElementById("first-box") as HTMLElement
    const secondBox = document.getElementById("second-box") as HTMLElement
    giveBox(row, { bottom: 100, height: 100, right: 400, width: 400 })
    Object.defineProperty(row, "scrollWidth", { value: 50_000 })
    giveBox(firstBox)
    giveBox(secondBox)

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const boxObserver = intersectionObservers[1]
      expect(boxObserver!.observe).not.toHaveBeenCalledWith(row)
      expect(boxObserver!.observe).toHaveBeenCalledWith(firstBox)
      expect(boxObserver!.observe).toHaveBeenCalledWith(secondBox)

      await boxObserver!.triggerIntersect(secondBox)
      await flushDomUpdates()
      expect(mockTranslateWalkedElement.mock.calls.map((call) => call[0])).toEqual([second])
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("splits a tall display: contents unit by the extent of its boxes", async () => {
    // Its own rect is 0×0, but what it renders spans 5000px — past the split
    // cap, so its paragraphs must be gated one by one instead of all at once.
    document.body.innerHTML = `<div id="wrapper"><p id="top">First paragraph</p><p id="bottom">Last paragraph</p></div>`
    const wrapper = document.getElementById("wrapper") as HTMLElement
    const top = document.getElementById("top") as HTMLElement
    const bottom = document.getElementById("bottom") as HTMLElement
    // The mock walk labels by direct text only; the real one labels this too.
    wrapper.setAttribute("data-read-frog-paragraph", "")
    giveBox(top, { top: 0, bottom: 20 })
    giveBox(bottom, { top: 5000, bottom: 5020 })

    const manager = new PageTranslationManager()
    try {
      await manager.start()
      await flushDomUpdates()

      const observed = intersectionObservers[0]!.observe.mock.calls.map((call) => call[0])
      expect(observed).toContain(top)
      expect(observed).toContain(bottom)
      expect(observed).not.toContain(wrapper)
      // Split, so nothing was left to gate through its boxes.
      expect(intersectionObservers).toHaveLength(1)
    } finally {
      if (manager.isActive) manager.stop()
    }
  })

  it("observes and translates hidden accordion content after it becomes visible", async () => {
    document.body.innerHTML = `
      <section id="accordion" hidden>
        <p id="panel">Accordion body</p>
      </section>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]
    const accordion = document.getElementById("accordion") as HTMLElement
    const panel = document.getElementById("panel") as HTMLElement

    expect(observer!.observe).not.toHaveBeenCalled()

    accordion.removeAttribute("hidden")
    await flushDomUpdates()

    expect(observer!.observe).toHaveBeenCalledWith(panel)

    await observer!.triggerIntersect(panel)
    await flushDomUpdates()

    expect(mockTranslateWalkedElement).toHaveBeenCalledWith(
      panel,
      "walk-id",
      DEFAULT_CONFIG,
      false,
      expect.anything(),
      expect.anything(),
    )

    manager.stop()
  })

  it("observes and translates aria-hidden content after a site-rule block becomes walkable", async () => {
    document.body.innerHTML = `
      <section id="accordion" data-site-rule-blocked aria-hidden="true">
        <p id="panel">Accordion body</p>
      </section>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]
    const accordion = document.getElementById("accordion") as HTMLElement
    const panel = document.getElementById("panel") as HTMLElement

    expect(observer!.observe).not.toHaveBeenCalled()

    accordion.setAttribute("aria-hidden", "false")
    await flushDomUpdates()

    expect(observer!.observe).toHaveBeenCalledWith(panel)

    await observer!.triggerIntersect(panel)
    await flushDomUpdates()

    expect(mockTranslateWalkedElement).toHaveBeenCalledWith(
      panel,
      "walk-id",
      DEFAULT_CONFIG,
      false,
      expect.anything(),
      expect.anything(),
    )

    manager.stop()
  })

  it("keeps style/class based re-walk behavior for existing hidden panels", async () => {
    document.body.innerHTML = `
      <section id="accordion" class="closed">
        <p id="panel">Accordion body</p>
      </section>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]
    const accordion = document.getElementById("accordion") as HTMLElement
    const panel = document.getElementById("panel") as HTMLElement

    expect(observer!.observe).not.toHaveBeenCalled()

    accordion.classList.remove("closed")
    await flushDomUpdates()

    expect(observer!.observe).toHaveBeenCalledWith(panel)

    await observer!.triggerIntersect(panel)
    await flushDomUpdates()

    expect(mockTranslateWalkedElement).toHaveBeenCalledWith(
      panel,
      "walk-id",
      DEFAULT_CONFIG,
      false,
      expect.anything(),
      expect.anything(),
    )

    manager.stop()
  })

  it("only rechecks branches with cached blockers after an ancestor attribute changes", async () => {
    document.body.innerHTML = `<div id="ancestor">
      <section><p id="blocked" hidden>Hidden content</p></section>
      <section id="unrelated"><p>Visible content</p></section>
    </div>`
    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    try {
      const ancestor = document.getElementById("ancestor") as HTMLElement
      const blocked = document.getElementById("blocked") as HTMLElement
      const unrelated = document.getElementById("unrelated") as HTMLElement
      mockIsDontWalkIntoAndDontTranslateAsChildElement.mockClear()
      mockWalkAndLabelElement.mockClear()

      ancestor.classList.add("highlighted")
      await flushDomUpdates()

      expect(mockIsDontWalkIntoAndDontTranslateAsChildElement).toHaveBeenCalledWith(
        blocked,
        DEFAULT_CONFIG,
      )
      expect(mockIsDontWalkIntoAndDontTranslateAsChildElement).not.toHaveBeenCalledWith(
        unrelated,
        DEFAULT_CONFIG,
      )
      expect(mockIsDontWalkIntoAndDontTranslateAsChildElement).not.toHaveBeenCalledWith(
        unrelated.firstElementChild,
        DEFAULT_CONFIG,
      )
      expect(mockWalkAndLabelElement).not.toHaveBeenCalled()
    } finally {
      manager.stop()
    }
  })

  it("retranslates an existing logical source after its text expands in place", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">Truncated tweet</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const source = document.getElementById("source")!.firstChild as Text
    const wrapper = document.createElement("span")
    wrapper.className = "read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    tweet.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: tweet,
      sourceTextContent: "Truncated tweet",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: null,
    }
    registerBilingualTranslationState(state)
    mockTranslateNodesBilingualMode.mockImplementation(async () => {
      unregisterBilingualTranslationState(state)
    })
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()

    source.data = "Expanded tweet content"
    await flushDomUpdates()

    expect(mockWalkAndLabelElement).toHaveBeenCalledWith(tweet, "walk-id", DEFAULT_CONFIG)
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledWith([tweet], "walk-id", DEFAULT_CONFIG)

    unregisterBilingualTranslationState(state)
    manager.stop()
  })

  it("runs another refresh when the source changes during a pending retranslation", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">Initial tweet</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const source = document.getElementById("source")!.firstChild as Text
    const createState = (): BilingualTranslationState => {
      const wrapper = document.createElement("span")
      wrapper.className = "read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      const state: BilingualTranslationState = {
        layoutSource: tweet,
        sourceTextContent: source.data,
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: null,
      }
      tweet.append(wrapper)
      registerBilingualTranslationState(state)
      return state
    }

    let activeState = createState()
    let resolveFirstRefresh!: () => void
    const firstRefresh = new Promise<void>((resolve) => {
      resolveFirstRefresh = resolve
    })
    mockTranslateNodesBilingualMode.mockImplementation(async () => {
      unregisterBilingualTranslationState(activeState)
      activeState.wrapper?.remove()
      if (mockTranslateNodesBilingualMode.mock.calls.length === 1) {
        activeState = createState()
        await firstRefresh
      }
    })
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()

    source.data = "Expanded once"
    await flushDomUpdates()
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)

    source.data = "Expanded twice"
    await flushDomUpdates()
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)

    resolveFirstRefresh()
    await flushDomUpdates()
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(2)

    unregisterBilingualTranslationState(activeState)
    manager.stop()
  })

  it("does not let a deferred refresh from an old session touch the restarted session", async () => {
    mockGetRandomUUID.mockReturnValueOnce("old-walk").mockReturnValueOnce("new-walk")
    document.body.innerHTML = `
      <p id="tweet"><span id="source">Initial tweet</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const source = document.getElementById("source")!.firstChild as Text
    const createState = (walkId: string): BilingualTranslationState => {
      const wrapper = document.createElement("span")
      wrapper.className = "read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      const state: BilingualTranslationState = {
        layoutSource: tweet,
        sourceTextContent: source.data,
        status: "active",
        walkId,
        wrapper,
        wrapperTextContent: null,
      }
      tweet.append(wrapper)
      registerBilingualTranslationState(state)
      return state
    }

    let resolveOldRefresh!: () => void
    let resolveNewRefresh!: () => void
    const oldRefresh = new Promise<void>((resolve) => {
      resolveOldRefresh = resolve
    })
    const newRefresh = new Promise<void>((resolve) => {
      resolveNewRefresh = resolve
    })
    let activeOldState: BilingualTranslationState | undefined
    let activeNewState: BilingualTranslationState | undefined
    let newWalkCalls = 0
    mockTranslateNodesBilingualMode.mockImplementation(async (_nodes, walkId) => {
      if (walkId === "old-walk") {
        if (activeOldState) {
          unregisterBilingualTranslationState(activeOldState)
          activeOldState.wrapper?.remove()
          activeOldState = undefined
        }
        await oldRefresh
      } else if (walkId === "new-walk") {
        if (activeNewState) {
          unregisterBilingualTranslationState(activeNewState)
          activeNewState.wrapper?.remove()
        }
        activeNewState = createState("new-walk")
        newWalkCalls += 1
        if (newWalkCalls === 1) await newRefresh
      }
    })

    activeOldState = createState("old-walk")
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()
    source.data = "Old session mutation"
    await flushDomUpdates()
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)

    manager.stop()
    await manager.start()
    await flushDomUpdates()

    activeNewState = createState("new-walk")
    source.data = "New session mutation one"
    await flushDomUpdates()
    source.data = "New session mutation two"
    await flushDomUpdates()
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(2)

    resolveOldRefresh()
    await flushDomUpdates()
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(2)

    resolveNewRefresh()
    await flushDomUpdates()
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(3)
    expect(mockTranslateNodesBilingualMode.mock.calls.map((call) => call[1])).toEqual([
      "old-walk",
      "new-walk",
      "new-walk",
    ])

    if (activeNewState) {
      unregisterBilingualTranslationState(activeNewState)
      activeNewState.wrapper?.remove()
    }
    manager.stop()
  })

  it("ignores the extension's own wrapper and error-host insertions (#1831)", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">Original tweet</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    tweet.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: tweet,
      sourceTextContent: "Original tweet",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: null,
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    mockWalkAndLabelElement.mockClear()
    mockTranslateNodesBilingualMode.mockClear()

    // Everything the extension inserts during a translation pass: translated
    // text inside the wrapper, an error shadow host, and a sibling wrapper.
    wrapper.append("译文文本")
    const errorHost = document.createElement("div")
    errorHost.className = "read-frog-react-shadow-host"
    wrapper.append(errorHost)
    const siblingWrapper = document.createElement("span")
    siblingWrapper.className = "notranslate read-frog-translated-content-wrapper"
    tweet.append(siblingWrapper)
    await flushDomUpdates()

    expect(mockWalkAndLabelElement).not.toHaveBeenCalled()
    expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()

    unregisterBilingualTranslationState(state)
    manager.stop()
  })

  it("ignores temporary wrappers around unchanged text inside a translated source (#2185)", async () => {
    document.body.innerHTML = `<p id="summary">Original summary</p>`

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]!
    const summary = document.getElementById("summary") as HTMLElement
    const source = summary.firstChild as Text
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("译文")
    summary.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: summary,
      sourceTextContent: "Original summary",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: "译文",
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    observer.observe.mockClear()
    mockWalkAndLabelElement.mockClear()
    mockTranslateNodesBilingualMode.mockClear()

    // Google AI Overview citation hover temporarily moves the existing Text
    // node into a decorator, then unwraps it while preserving child nodes.
    for (let i = 0; i < 3; i += 1) {
      const decorator = document.createElement("span")
      decorator.className = "yADgie"
      decorator.append(source)
      summary.prepend(decorator)
      await flushDomUpdates()

      summary.insertBefore(source, decorator)
      decorator.remove()
      await flushDomUpdates()
    }

    expect(observer.observe).not.toHaveBeenCalled()
    expect(mockWalkAndLabelElement).not.toHaveBeenCalled()
    expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()
    expect(summary.querySelectorAll(".read-frog-translated-content-wrapper")).toHaveLength(1)

    unregisterBilingualTranslationState(state)
    manager.stop()
  })

  it("does not promote a node added into a STALE bilingual source to its own unit (#2185)", async () => {
    // The shipped #2186 guard only fired while the enclosing source was still
    // CURRENT. A genuine mid-sentence insertion makes it stale, so the addition
    // fell through and observeTopLevelParagraphs promoted the inline span to a
    // unit of its own -- the same defect, on the other half of the branch.
    document.body.innerHTML = `<p id="summary">Original summary</p>`

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]!
    const summary = document.getElementById("summary") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("译文")
    summary.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: summary,
      sourceTextContent: "Original summary",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: "译文",
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    observer.observe.mockClear()
    mockWalkAndLabelElement.mockClear()
    mockTranslateNodesBilingualMode.mockClear()

    try {
      // A genuinely new inline run mid-sentence: the source's host text changes,
      // so the state goes stale and the budgeted retranslation path owns it.
      const inserted = document.createElement("span")
      inserted.textContent = " and a newly inserted clause"
      summary.insertBefore(inserted, wrapper)
      await flushDomUpdates()

      // The addition must never become a walk root of its own.
      expect(observer.observe).not.toHaveBeenCalledWith(inserted)
      expect(mockWalkAndLabelElement.mock.calls.some(([element]) => element === inserted)).toBe(
        false,
      )

      // ...but the enclosing unit still recovers, exactly once.
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledWith(
        [summary],
        expect.any(String),
        DEFAULT_CONFIG,
      )
    } finally {
      unregisterBilingualTranslationState(state)
      manager.stop()
    }
  })

  it("still walks additions that are not inside any registered source", async () => {
    // Anti-dead-zone guard: the currency-independent skip must not swallow
    // ordinary infinite-scroll content appended beside a translated paragraph.
    document.body.innerHTML = `<div id="feed"><p id="first">First paragraph</p></div>`

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]!
    const feed = document.getElementById("feed") as HTMLElement
    const first = document.getElementById("first") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("译文")
    first.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: first,
      sourceTextContent: "First paragraph",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: "译文",
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    observer.observe.mockClear()
    mockWalkAndLabelElement.mockClear()

    try {
      const second = document.createElement("p")
      second.id = "second"
      second.textContent = "Second paragraph"
      feed.append(second)
      await flushDomUpdates()

      expect(mockWalkAndLabelElement.mock.calls.some(([element]) => element === second)).toBe(true)
      expect(observer.observe).toHaveBeenCalledWith(second)
    } finally {
      unregisterBilingualTranslationState(state)
      manager.stop()
    }
  })

  it("does not match translationOnly anchors, so their additions keep being walked", async () => {
    // The guard reads the bilingual registries, so an ordinary translationOnly
    // anchor never matches. That is load-bearing, not incidental:
    // translationOnly staleness is RUN-scoped (isTranslationOnlySwapRecordCurrent
    // recurses only into record.runNodes), so a node appended BESIDE a recorded
    // run can never make the anchor stale. Matching anchors here would turn them
    // into permanent no-walk dead zones with nothing to rescue the addition.
    // The guard also matches a source the manager holds (findHeldSource), in any
    // mode, but the same lookup marks that source stale, so its additions are
    // translated with it.
    document.body.innerHTML = `<p id="bio">你好世界</p>`

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]!
    const bio = document.getElementById("bio") as HTMLElement
    registerTranslationOnlyAnchorState({
      anchor: bio,
      attributeAdjustments: [],
      swaps: [],
    })
    await flushDomUpdates()
    observer.observe.mockClear()
    mockWalkAndLabelElement.mockClear()

    try {
      const added = document.createElement("span")
      added.textContent = "A later untranslated clause"
      bio.append(added)
      await flushDomUpdates()

      expect(mockWalkAndLabelElement.mock.calls.some(([element]) => element === added)).toBe(true)
      expect(observer.observe).toHaveBeenCalledWith(added)
    } finally {
      unregisterTranslationOnlyAnchorState(bio)
      manager.stop()
    }
  })

  it("ignores decorators inside current virtual paragraph groups but retranslates text changes", async () => {
    document.body.innerHTML = `<div id="summary" style="white-space: pre-wrap"><span>First paragraph</span>\n\n<span>Second paragraph</span></div>`
    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]!
    const summary = document.getElementById("summary") as HTMLElement
    const sourceSpan = summary.firstElementChild as HTMLElement
    const source = sourceSpan.firstChild as Text
    const group: VirtualParagraphGroup = {
      id: "virtual-group",
      walkId: "walk-id",
      status: "active",
      layoutSource: summary,
      wrappers: new Set(),
      splitRecords: [],
      sourceSnapshots: [...summary.childNodes].map((node) => ({
        source: node as Text | HTMLElement,
        parent: summary,
        value: node.textContent ?? "",
      })),
      sourceTextContent: summary.textContent ?? "",
      wrapperPlacements: new Map(),
    }
    for (const span of [...summary.children]) {
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      wrapper.textContent = "译文"
      span.after(wrapper)
      group.wrappers.add(wrapper)
    }
    registerVirtualParagraphGroup(group)
    markVirtualParagraphGroupInserted(group)
    await flushDomUpdates()
    observer.observe.mockClear()
    mockWalkAndLabelElement.mockClear()
    mockTranslateNodesBilingualMode.mockClear()

    try {
      for (let i = 0; i < 3; i += 1) {
        // The atomic inline source stays in place; only its descendant Text
        // moves, so the group's snapshots and wrapper placement remain valid.
        const decorator = document.createElement("span")
        decorator.append(source)
        sourceSpan.append(decorator)
        await flushDomUpdates()
        expect(isVirtualParagraphGroupCurrent(group)).toBe(true)

        sourceSpan.insertBefore(source, decorator)
        decorator.remove()
        await flushDomUpdates()
      }
      expect(observer.observe).not.toHaveBeenCalled()
      expect(mockWalkAndLabelElement).not.toHaveBeenCalled()
      expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()
      expect(summary.querySelectorAll(".read-frog-translated-content-wrapper")).toHaveLength(2)

      source.data = "Updated first paragraph"
      await flushDomUpdates()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledExactlyOnceWith(
        [summary],
        "walk-id",
        DEFAULT_CONFIG,
      )
    } finally {
      unregisterVirtualParagraphGroup(group)
      manager.stop()
    }
  })

  it.each([
    ["childList", 1],
    ["characterData", 1],
    ["childList", 2],
    ["characterData", 2],
    ["childList", 3],
    ["characterData", 3],
  ] as const)(
    "handles %s after sibling CSS reveals a depth-%i shadow tree",
    async (mutationType, depth) => {
      document.head.innerHTML = `<style>.collapsed + [data-shadow-host] { display: none; }</style>`
      document.body.innerHTML = `<p id="summary">Original summary</p>`
      mockIsDontWalkIntoAndDontTranslateAsChildElement.mockImplementation(
        (element: HTMLElement) =>
          isBlockedForTraversal(element) || getComputedStyle(element).display === "none",
      )
      const manager = new PageTranslationManager()
      await manager.start()
      await flushDomUpdates()

      const summary = document.getElementById("summary") as HTMLElement
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.textContent = "译文"
      summary.append(wrapper)
      const state: BilingualTranslationState = {
        layoutSource: summary,
        sourceTextContent: "Original summary",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: "译文",
      }
      registerBilingualTranslationState(state)
      let shadowState: BilingualTranslationState | undefined
      try {
        const controller = document.createElement("span")
        controller.className = "collapsed"
        const host = document.createElement("span")
        host.setAttribute("data-shadow-host", "")
        let innerHost = host
        let container = document.createElement("div")
        for (let index = 0; index < Math.min(depth, 2); index += 1) {
          container = document.createElement("div")
          innerHost.attachShadow({ mode: "open" }).append(container)
          if (index + 1 < Math.min(depth, 2)) {
            innerHost = document.createElement("span")
            container.append(innerHost)
          }
        }
        const paragraph = document.createElement("p")
        paragraph.textContent = "Initial shadow content"
        container.append(paragraph)
        summary.prepend(controller, host)
        await flushDomUpdates()
        if (depth === 3) {
          // Discover additional isolated roots even when their insertion is
          // reported by an observer inside a currently blocked outer host.
          const addedHost = document.createElement("span")
          const addedContainer = document.createElement("div")
          addedHost.attachShadow({ mode: "open" }).append(addedContainer)
          addedContainer.append(paragraph)
          container.append(addedHost)
          container = addedContainer
          await flushDomUpdates()
        }
        const observer = intersectionObservers[0]!
        expect(observer.observe).not.toHaveBeenCalledWith(paragraph)
        mockWalkAndLabelElement.mockClear()
        observer.observe.mockClear()

        const hiddenParagraph = document.createElement("p")
        hiddenParagraph.textContent = "Added while hidden"
        container.append(hiddenParagraph)
        await flushDomUpdates()
        expect(mockWalkAndLabelElement).not.toHaveBeenCalled()
        expect(observer.observe).not.toHaveBeenCalled()

        controller.classList.remove("collapsed")
        await flushDomUpdates()
        mockWalkAndLabelElement.mockClear()
        const changedParagraph =
          mutationType === "childList" ? document.createElement("p") : paragraph
        if (mutationType === "childList") {
          changedParagraph.textContent = "Visible shadow update"
          container.append(changedParagraph)
        } else {
          ;(changedParagraph.firstChild as Text).data = "Visible shadow update"
        }
        await flushDomUpdates()
        expect(observer.observe).toHaveBeenCalledWith(changedParagraph)
        expect(mockWalkAndLabelElement).toHaveBeenCalledTimes(1)
        await observer.triggerIntersect(changedParagraph)
        await flushDomUpdates()
        expect(mockTranslateWalkedElement).toHaveBeenCalledWith(
          changedParagraph,
          "walk-id",
          DEFAULT_CONFIG,
          false,
          expect.anything(),
          expect.anything(),
        )

        const shadowWrapper = document.createElement("span")
        shadowWrapper.className = "notranslate read-frog-translated-content-wrapper"
        shadowWrapper.textContent = "新译文"
        changedParagraph.append(shadowWrapper)
        shadowState = {
          layoutSource: changedParagraph,
          sourceTextContent: "Visible shadow update",
          status: "active",
          walkId: "walk-id",
          wrapper: shadowWrapper,
          wrapperTextContent: "新译文",
        }
        registerBilingualTranslationState(shadowState)
        await flushDomUpdates()
        mockTranslateNodesBilingualMode.mockClear()
        controller.classList.add("collapsed")
        await flushDomUpdates()
        ;(changedParagraph.firstChild as Text).data = "Hidden text edit"
        await flushDomUpdates()
        expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()

        controller.classList.remove("collapsed")
        await flushDomUpdates()
        expect(mockTranslateNodesBilingualMode).toHaveBeenCalledExactlyOnceWith(
          [changedParagraph],
          "walk-id",
          DEFAULT_CONFIG,
        )
      } finally {
        if (shadowState) unregisterBilingualTranslationState(shadowState)
        unregisterBilingualTranslationState(state)
        manager.stop()
      }
    },
  )

  it.each(["reveal", "detach", "stop"])(
    "retains blocked stale sources until %s",
    async (action) => {
      const host = document.createElement("span")
      const container = document.createElement("div")
      container.innerHTML = `<p>Initial content</p>`
      host.attachShadow({ mode: "open" }).append(container)
      document.body.append(host)
      mockIsDontWalkIntoButTranslateAsChildElement.mockImplementation((element: HTMLElement) =>
        element.classList.contains("notranslate"),
      )
      mockHasNoWalkAncestor.mockImplementation((element: HTMLElement) => {
        let parent = element.parentElement
        while (parent) {
          if (isBlockedForTraversal(parent) || parent.classList.contains("notranslate")) return true
          parent = parent.parentElement
        }
        return false
      })
      const manager = new PageTranslationManager()
      await manager.start()
      await flushDomUpdates()

      const paragraph = container.firstElementChild as HTMLElement
      const source = paragraph.firstChild as Text
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.textContent = "译文"
      paragraph.append(wrapper)
      const state: BilingualTranslationState = {
        layoutSource: paragraph,
        sourceTextContent: "Initial content",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: "译文",
      }
      registerBilingualTranslationState(state)
      try {
        await flushDomUpdates()
        mockWalkAndLabelElement.mockClear()
        mockTranslateNodesBilingualMode.mockClear()
        container.classList.add("notranslate")
        await flushDomUpdates()
        source.data = "Edit while excluded"
        await flushDomUpdates()
        source.data = "Latest edit while excluded"
        await flushDomUpdates()
        expect(mockWalkAndLabelElement).not.toHaveBeenCalled()
        expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()

        host.hidden = true
        await flushDomUpdates()
        container.classList.remove("notranslate")
        await flushDomUpdates()
        expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()
        if (action === "detach") host.remove()
        if (action === "stop") manager.stop()
        host.hidden = false
        await flushDomUpdates()
        document.body.classList.add("unrelated-change")
        await flushDomUpdates()
        expect(source.data).toBe("Latest edit while excluded")
        expect(mockTranslateNodesBilingualMode.mock.calls).toEqual(
          action === "reveal" ? [[[paragraph], "walk-id", DEFAULT_CONFIG]] : [],
        )
      } finally {
        unregisterBilingualTranslationState(state)
        manager.stop()
      }
    },
  )

  it.each([8, 64])("bounds ancestor checks when inserting a subtree of depth %i", async (depth) => {
    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    try {
      const container = document.createElement("div")
      let leaf = container
      for (let index = 1; index < depth; index += 1) {
        const child = document.createElement("div")
        leaf.append(child)
        leaf = child
      }
      const paragraph = document.createElement("p")
      paragraph.textContent = "Deeply nested content"
      leaf.append(paragraph)
      mockHasNoWalkAncestor.mockClear()

      document.body.append(container)
      await flushDomUpdates()

      // One check for labeling and one for isolated observer discovery;
      // neither should walk the ancestor chain again for every descendant.
      expect(mockHasNoWalkAncestor.mock.calls.map(([element]) => element)).toEqual([
        container,
        container,
      ])
      expect(intersectionObservers[0]!.observe).toHaveBeenCalledWith(paragraph)
    } finally {
      manager.stop()
    }
  })

  it.each(["current source", "new source", "unblocked source"])(
    "walks nested shadow content once under a %s (#2185)",
    async (sourceKind) => {
      document.body.innerHTML = `<p id="summary">Original summary</p>`

      const manager = new PageTranslationManager()
      await manager.start()
      await flushDomUpdates()

      const observer = intersectionObservers[0]!
      const summary = document.getElementById("summary") as HTMLElement
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      wrapper.append("译文")
      summary.append(wrapper)
      const state: BilingualTranslationState = {
        layoutSource: summary,
        sourceTextContent: "Original summary",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: "译文",
      }
      if (sourceKind === "current source") registerBilingualTranslationState(state)
      await flushDomUpdates()
      observer.observe.mockClear()

      const host = document.createElement("span")
      const shadowRoot = host.attachShadow({ mode: "open" })
      const shadowContainer = document.createElement("div")
      shadowContainer.innerHTML = `<p id="shadow-paragraph">New shadow content</p>`
      shadowRoot.append(shadowContainer)
      const paragraphs = [shadowContainer.firstElementChild as HTMLElement]
      let innermostContainer = shadowContainer
      for (let depth = 1; depth < 4; depth += 1) {
        const nestedHost = document.createElement("span")
        const nestedContainer = document.createElement("div")
        nestedContainer.innerHTML = `<p>Shadow content at depth ${depth}</p>`
        nestedHost.attachShadow({ mode: "open" }).append(nestedContainer)
        innermostContainer.append(nestedHost)
        innermostContainer = nestedContainer
        paragraphs.push(nestedContainer.firstElementChild as HTMLElement)
      }
      host.hidden = sourceKind === "unblocked source"
      mockWalkAndLabelElement.mockClear()
      try {
        summary.prepend(host)
        await flushDomUpdates()

        if (sourceKind === "unblocked source") {
          mockWalkAndLabelElement.mockClear()
          host.hidden = false
          await flushDomUpdates()
        }
        expect(mockWalkAndLabelElement).toHaveBeenCalledExactlyOnceWith(
          sourceKind === "current source" ? shadowContainer : host,
          "walk-id",
          DEFAULT_CONFIG,
          expect.anything(),
        )
        for (const paragraph of paragraphs) {
          expect(observer.observe).toHaveBeenCalledWith(paragraph)
        }

        // Register every nested observer even though labeling starts only once.
        observer.observe.mockClear()
        mockWalkAndLabelElement.mockClear()
        const laterParagraph = document.createElement("p")
        laterParagraph.textContent = "Later innermost content"
        innermostContainer.append(laterParagraph)
        await flushDomUpdates()
        expect(observer.observe).toHaveBeenCalledExactlyOnceWith(laterParagraph)
        expect(mockWalkAndLabelElement).toHaveBeenCalledTimes(1)
      } finally {
        unregisterBilingualTranslationState(state)
        manager.stop()
      }
    },
  )

  it.each([
    ["host", "class", "notranslate"],
    ["ancestor", "class", "notranslate"],
    ["host", "hidden", ""],
    ["ancestor", "hidden", ""],
    ["host", "aria-hidden", "true"],
    ["ancestor", "aria-hidden", "true"],
    ["nested host", "class", "notranslate"],
    ["nested host", "hidden", ""],
    ["nested host", "aria-hidden", "true"],
    ["nested shadow host", "class", "notranslate"],
    ["nested shadow host", "hidden", ""],
    ["nested shadow host", "aria-hidden", "true"],
    ["nested dynamic shadow host", "class", "notranslate"],
    ["nested dynamic shadow host", "hidden", ""],
    ["nested dynamic shadow host", "aria-hidden", "true"],
    ["ancestor selector", "class", "collapsed"],
    ["ancestor selector", "aria-hidden", "true"],
  ])(
    "observes later shadow mutations after a blocked %s (%s) becomes walkable",
    async (blockedTarget, attribute, value) => {
      document.body.innerHTML = `<p id="summary">Original summary</p>`

      const manager = new PageTranslationManager()
      await manager.start()
      await flushDomUpdates()

      const observer = intersectionObservers[0]!
      const summary = document.getElementById("summary") as HTMLElement
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      wrapper.append("译文")
      summary.append(wrapper)
      const state: BilingualTranslationState = {
        layoutSource: summary,
        sourceTextContent: "Original summary",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: "译文",
      }
      registerBilingualTranslationState(state)
      await flushDomUpdates()
      observer.observe.mockClear()
      mockWalkAndLabelElement.mockClear()
      mockIsDontWalkIntoButTranslateAsChildElement.mockImplementation((element: HTMLElement) =>
        element.classList.contains("notranslate"),
      )

      mockHasNoWalkAncestor.mockImplementation((element: HTMLElement) => {
        let parent = element.parentElement
        while (parent) {
          if (isBlockedForTraversal(parent) || parent.classList.contains("notranslate")) return true
          parent = parent.parentElement
        }
        return false
      })

      const host = document.createElement("span")
      const blockedElement = blockedTarget === "host" ? host : document.createElement("span")
      if (blockedTarget.includes("shadow host")) {
        blockedElement.attachShadow({ mode: "open" }).append(host)
      } else if (blockedElement !== host) {
        blockedElement.append(host)
      }
      if (blockedTarget === "ancestor selector") {
        document.head.innerHTML = `<style>
          [data-css-container].collapsed [data-css-hidden],
          [data-css-container][aria-hidden="true"] [data-css-hidden] { display: none; }
        </style>`
        blockedElement.setAttribute("data-css-container", "")
        host.setAttribute("data-css-hidden", "")
        mockIsDontWalkIntoAndDontTranslateAsChildElement.mockImplementation(
          (element: HTMLElement) =>
            isBlockedForTraversal(element) || getComputedStyle(element).display === "none",
        )
      } else {
        blockedElement.setAttribute("data-site-rule-blocked", "")
      }
      blockedElement.setAttribute(attribute, value)
      if (blockedTarget.startsWith("nested")) {
        host.setAttribute("data-site-rule-blocked", "")
        host.setAttribute(attribute, value)
      }
      const shadowRoot = host.attachShadow({ mode: "open" })
      const shadowContainer = document.createElement("div")
      shadowContainer.innerHTML = `<p id="blocked-shadow-paragraph">Blocked shadow content</p>`
      shadowRoot.append(shadowContainer)
      summary.prepend(blockedElement)
      await flushDomUpdates()

      const shadowParagraph = shadowRoot.getElementById("blocked-shadow-paragraph") as HTMLElement
      expect(observer.observe).not.toHaveBeenCalledWith(shadowParagraph)
      expect(mockWalkAndLabelElement).not.toHaveBeenCalledWith(
        shadowContainer,
        "walk-id",
        DEFAULT_CONFIG,
        expect.anything(),
      )

      blockedElement.removeAttribute(attribute)
      await flushDomUpdates()

      let mutationContainer = shadowContainer
      if (blockedTarget === "nested dynamic shadow host") {
        // The top-level shadow child is still blocked. Adding a host beneath
        // it must retain the gate.
        const addedHost = document.createElement("span")
        mutationContainer = document.createElement("div")
        addedHost.attachShadow({ mode: "open" }).append(mutationContainer)
        host.append(addedHost)
        await flushDomUpdates()
      }
      observer.observe.mockClear()

      // Unblocking the outer ancestor must preserve any remaining inner gate,
      // including for content added while that host is still blocked.
      mockWalkAndLabelElement.mockClear()
      const paragraphAfterOuterUnblock = document.createElement("p")
      paragraphAfterOuterUnblock.textContent = "Content added after the outer element opens"
      mutationContainer.append(paragraphAfterOuterUnblock)
      await flushDomUpdates()

      const stillBlocked = blockedTarget.startsWith("nested")
      expect(observer.observe).toHaveBeenCalledTimes(stillBlocked ? 0 : 1)
      expect(mockWalkAndLabelElement).toHaveBeenCalledTimes(stillBlocked ? 0 : 1)

      if (stillBlocked) host.removeAttribute(attribute)
      await flushDomUpdates()
      expect(observer.observe).toHaveBeenCalledWith(paragraphAfterOuterUnblock)
      observer.observe.mockClear()

      const laterParagraph = document.createElement("p")
      laterParagraph.textContent = "Content added after unblocking"
      mutationContainer.append(laterParagraph)
      await flushDomUpdates()

      expect(observer.observe).toHaveBeenCalledWith(laterParagraph)
      await observer.triggerIntersect(laterParagraph)
      await flushDomUpdates()
      expect(mockTranslateWalkedElement).toHaveBeenCalledWith(
        laterParagraph,
        "walk-id",
        DEFAULT_CONFIG,
        false,
        expect.anything(),
        expect.anything(),
      )

      // Text edits must also reach the stale-source retranslation path.
      const shadowWrapper = document.createElement("span")
      shadowWrapper.className = "notranslate read-frog-translated-content-wrapper"
      shadowWrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      shadowWrapper.textContent = "后续译文"
      laterParagraph.append(shadowWrapper)
      const shadowState: BilingualTranslationState = {
        layoutSource: laterParagraph,
        sourceTextContent: "Content added after unblocking",
        status: "active",
        walkId: "walk-id",
        wrapper: shadowWrapper,
        wrapperTextContent: "后续译文",
      }
      registerBilingualTranslationState(shadowState)
      await flushDomUpdates()
      mockTranslateNodesBilingualMode.mockClear()

      ;(laterParagraph.firstChild as Text).data = "Updated shadow content"
      await flushDomUpdates()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledExactlyOnceWith(
        [laterParagraph],
        "walk-id",
        DEFAULT_CONFIG,
      )

      unregisterBilingualTranslationState(shadowState)
      unregisterBilingualTranslationState(state)
      manager.stop()
    },
  )

  it("retranslates exactly once when the site re-renders a node containing our wrapper (#1831)", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">Original content</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const createState = (sourceText: string): BilingualTranslationState => {
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      wrapper.append(`${sourceText} 的译文`)
      tweet.append(wrapper)
      const state: BilingualTranslationState = {
        layoutSource: tweet,
        sourceTextContent: sourceText,
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: null,
      }
      registerBilingualTranslationState(state)
      return state
    }

    let activeState = createState("Original content")
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()
    mockTranslateNodesBilingualMode.mockImplementation(async () => {
      // The real translation dance: tear down the stale generation, insert a
      // fresh wrapper, re-register state for the current host text.
      unregisterBilingualTranslationState(activeState)
      if (activeState.wrapper) {
        markExtensionDrivenNodeRemoval(activeState.wrapper)
        activeState.wrapper.remove()
      }
      activeState = createState("Re-rendered content")
    })

    // Site re-render: replace the source span wholesale (framework-style).
    const oldSpan = document.getElementById("source") as HTMLElement
    const newSpan = document.createElement("span")
    newSpan.id = "source"
    newSpan.textContent = "Re-rendered content"
    tweet.replaceChild(newSpan, oldSpan)
    await flushDomUpdates()
    await flushDomUpdates()
    await flushDomUpdates()

    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll(".read-frog-translated-content-wrapper").length).toBe(1)

    unregisterBilingualTranslationState(activeState)
    manager.stop()
  })

  it("still retranslates once when the site removes our wrapper (#1831)", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">Original content</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("译文文本")
    tweet.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: tweet,
      sourceTextContent: "Original content",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: null,
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()
    mockTranslateNodesBilingualMode.mockImplementation(async () => {
      unregisterBilingualTranslationState(state)
    })

    // Site-driven removal — NOT marked as extension-initiated.
    wrapper.remove()
    await flushDomUpdates()

    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledWith([tweet], "walk-id", DEFAULT_CONFIG)

    manager.stop()
  })

  it("retranslates when the site rewrites text inside our wrapper (#1918)", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">English title</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("中文译文")
    tweet.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: tweet,
      sourceTextContent: "English title",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: wrapper.textContent,
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()
    mockTranslateNodesBilingualMode.mockImplementation(async () => {
      unregisterBilingualTranslationState(state)
    })

    // CNBC-style truncation script: a characterData write on the text node
    // INSIDE our wrapper, replacing the translation with clipped English.
    const translatedTextNode = wrapper.firstChild as Text
    translatedTextNode.data = "English title…"
    await flushDomUpdates()

    expect(mockWalkAndLabelElement).toHaveBeenCalledWith(tweet, "walk-id", DEFAULT_CONFIG)
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledWith([tweet], "walk-id", DEFAULT_CONFIG)

    manager.stop()
  })

  it("retranslates when the site replaces our translated node inside the wrapper (#1918)", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">English title</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("中文译文")
    tweet.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: tweet,
      sourceTextContent: "English title",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: wrapper.textContent,
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()
    mockTranslateNodesBilingualMode.mockImplementation(async () => {
      unregisterBilingualTranslationState(state)
    })

    // Framework-style childList tamper: our text node swapped for a site span.
    const siteSpan = document.createElement("span")
    siteSpan.textContent = "English title…"
    wrapper.replaceChildren(siteSpan)
    await flushDomUpdates()

    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(1)
    expect(mockTranslateNodesBilingualMode).toHaveBeenCalledWith([tweet], "walk-id", DEFAULT_CONFIG)

    manager.stop()
  })

  it("ignores in-wrapper mutations that leave the wrapper text unchanged (#1918)", async () => {
    document.body.innerHTML = `
      <p id="tweet"><span id="source">English title</span></p>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const tweet = document.getElementById("tweet") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("中文译文")
    tweet.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: tweet,
      sourceTextContent: "English title",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: wrapper.textContent,
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    mockWalkAndLabelElement.mockClear()
    mockTranslateNodesBilingualMode.mockClear()

    // Node identity churn with identical text (React re-render writing the
    // same content) must stay classified as self-inflicted noise.
    wrapper.replaceChildren(document.createTextNode("中文译文"))
    await flushDomUpdates()

    expect(mockWalkAndLabelElement).not.toHaveBeenCalled()
    expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()

    unregisterBilingualTranslationState(state)
    manager.stop()
  })

  it("caps tamper-driven retranslation passes behind the budget (#1918)", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }

    try {
      document.body.innerHTML = `
        <p id="tweet"><span id="source">English title</span></p>
      `

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      const tweet = document.getElementById("tweet") as HTMLElement
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      wrapper.append("译文 0")
      tweet.append(wrapper)
      const translatedTextNode = wrapper.firstChild as Text
      // Snapshot never matches the wrapper, so every in-wrapper rewrite marks
      // the source stale — a site truncation script fighting our repairs.
      const state: BilingualTranslationState = {
        layoutSource: tweet,
        sourceTextContent: "English title",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: "expected 译文",
      }
      registerBilingualTranslationState(state)
      await flushWithFakeTimers()
      mockTranslateNodesBilingualMode.mockClear()

      let churn = 0
      mockTranslateNodesBilingualMode.mockImplementation(async () => {
        churn += 1
        translatedTextNode.data = `译文 ${churn}`
        await flushWithFakeTimers(2)
      })

      translatedTextNode.data = "译文 start"
      await flushWithFakeTimers(8)

      // Same #1831 protections, new record class: per-invocation pass cap…
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(3)
      expect((manager as any).pendingRetranslateRetries.size).toBe(1)

      // …then the debounced retry burns the rest of the per-window budget.
      await vi.advanceTimersByTimeAsync(1000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(6)

      manager.stop()
      expect((manager as any).pendingRetranslateRetries.size).toBe(0)

      unregisterBilingualTranslationState(state)
    } finally {
      vi.useRealTimers()
    }
  })

  it("caps retranslation passes and defers perpetual churn behind a debounced retry (#1831)", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }

    try {
      document.body.innerHTML = `
        <p id="tweet"><span id="source">Ticker 0</span></p>
      `

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      const tweet = document.getElementById("tweet") as HTMLElement
      const source = document.getElementById("source")!.firstChild as Text
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      tweet.append(wrapper)
      // Snapshot never matches, so every mutation marks the source stale —
      // the pathological ticker page. Its words change, so only the budget
      // holds it back.
      const state: BilingualTranslationState = {
        layoutSource: tweet,
        sourceTextContent: "never matches",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: null,
      }
      registerBilingualTranslationState(state)
      await flushWithFakeTimers()
      mockTranslateNodesBilingualMode.mockClear()

      let churn = 0
      mockTranslateNodesBilingualMode.mockImplementation(async () => {
        churn += 1
        source.data = `Ticker ${String.fromCharCode(96 + churn)}`
        // Let the observer deliver the mutation before this pass resolves so
        // the do/while sees a bumped version every time.
        await flushWithFakeTimers(2)
      })

      source.data = "Ticker start"
      await flushWithFakeTimers(8)

      // Per-invocation cap: exactly MAX_REFRESH_PASSES synchronous passes.
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(3)
      expect((manager as any).pendingRetranslateRetries.size).toBe(1)

      // Debounced retry fires and burns the rest of the per-window budget.
      await vi.advanceTimersByTimeAsync(1000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(6)

      // Budget exhausted: the next retry is a no-op that re-arms itself.
      await vi.advanceTimersByTimeAsync(1000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(6)

      // stop() cancels pending retries; nothing fires afterwards.
      manager.stop()
      expect((manager as any).pendingRetranslateRetries.size).toBe(0)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(6)

      unregisterBilingualTranslationState(state)
    } finally {
      vi.useRealTimers()
    }
  })

  it("stops following a source once only its numbers keep changing", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }

    try {
      document.body.innerHTML = `
        <p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>
      `

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      const ticker = document.getElementById("ticker") as HTMLElement
      const words = ticker.firstChild as Text
      const price = document.getElementById("price")!.firstChild as Text
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      wrapper.textContent = "比特币以 97,123.45 美元交易"
      ticker.append(wrapper)
      // Snapshot never matches, so every change marks the source stale.
      const state: BilingualTranslationState = {
        layoutSource: ticker,
        sourceTextContent: "never matches",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: wrapper.textContent,
      }
      registerBilingualTranslationState(state)
      await flushWithFakeTimers()
      mockTranslateNodesBilingualMode.mockClear()

      // A window apart, so the per-window budget never holds a pass back.
      const change = async (node: Text, data: string) => {
        node.data = data
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }

      // The first retranslation, which has no earlier text to compare with, then three
      // for its numbers alone, a sign included…
      for (const value of ["97,201.10", "96,850.42", "-1,004.77", "98,000.00"]) {
        await change(price, value)
      }
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)

      // …after which new numbers alone leave it as it is,
      for (const value of ["97,555.55", "96,001.02", "99,999.99"]) {
        await change(price, value)
      }
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)

      // A source that shows no finished translation, here after a failed pass, goes
      // again a minute after its last pass, even if it stops changing,
      state.wrapperTextContent = null
      await change(price, "98,765.43")
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(4_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(1_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(5)
      state.wrapperTextContent = wrapper.textContent
      await change(price, "98,765.46")
      await vi.advanceTimersByTimeAsync(120_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(5)

      // while new words still retranslate it.
      await change(words, "Bitcoin falls to ")
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(6)

      manager.stop()
      unregisterBilingualTranslationState(state)
    } finally {
      vi.useRealTimers()
    }
  })

  it("counts number-only changes in translationOnly by the source text, not by our wording", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })

    try {
      document.body.innerHTML = `
        <p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>
      `

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      const ticker = document.getElementById("ticker") as HTMLElement
      const price = document.getElementById("price")!
      const words = ticker.firstChild as Text
      const priceText = price.firstChild as Text
      const unit = ticker.lastChild as Text
      // Swaps the paragraph in place as translationOnly does, restoring its own previous
      // swap first, and words the translation differently each time, as an LLM can.
      const wordings = ["比特币交易价格为 ", "比特币的交易价格是 ", "比特币目前报价 "]
      let swaps = 0
      const swap = () => {
        for (const record of getTranslationOnlyAnchorState(ticker)?.swaps ?? []) {
          for (const item of record.items) {
            if (item.node.data !== item.translatedValue) continue
            markExtensionDrivenCharacterData(item.node, item.originalValue)
            item.node.data = item.originalValue
          }
        }
        const items = [
          { node: words, originalValue: words.data, translatedValue: wordings[swaps++ % 3]! },
          { node: priceText, originalValue: priceText.data, translatedValue: priceText.data },
          { node: unit, originalValue: unit.data, translatedValue: " 美元" },
        ]
        for (const item of items) {
          markExtensionDrivenCharacterData(item.node, item.translatedValue)
          item.node.data = item.translatedValue
        }
        const runNodes = [words, price, unit]
        registerTranslationOnlyAnchorState({
          anchor: ticker,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes,
              expectedRunText: collectTranslationOnlyRunText(runNodes),
              items,
              attributeItems: [],
            },
          ],
        })
      }
      swap()
      // An earlier pass failed and left its error wrapper, which later swaps leave in place.
      const leftover = document.createElement("span")
      leftover.className = "notranslate read-frog-translated-content-wrapper"
      leftover.innerHTML = `<div class="read-frog-translation-error-container"></div>`
      ticker.append(leftover)
      await flushWithFakeTimers()
      mockTranslateNodes.mockReset().mockImplementation(async () => swap())

      const changePrice = async (data: string) => {
        priceText.data = data
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }

      for (const value of ["97,201.10", "96,850.42", "-1,004.77", "98,000.00"]) {
        await changePrice(value)
      }
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

      for (const value of ["97,555.55", "96,001.02", "99,999.99"]) {
        await changePrice(value)
      }
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)
      expect(words.data).not.toBe("Bitcoin trades at ")

      // The site writes new words over our translation.
      words.data = "Bitcoin falls to "
      await flushWithFakeTimers()
      expect(mockTranslateNodes).toHaveBeenCalledTimes(5)

      manager.stop()
      unregisterTranslationOnlyAnchorState(ticker)
    } finally {
      vi.useRealTimers()
    }
  })

  it("puts the site's new numbers into a translationOnly translation at the cap", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })

    try {
      // React renders `Bitcoin trades at {price} dollars` as three adjacent text nodes.
      document.body.innerHTML = `<p id="ticker"></p>`
      const ticker = document.getElementById("ticker") as HTMLElement
      const words = document.createTextNode("Bitcoin trades at ")
      const price = document.createTextNode("97,123.45")
      const unit = document.createTextNode(" dollars")
      ticker.append(words, price, unit)

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      // Swaps as translationOnly does for a run of text nodes: the whole translation in the
      // first node, the others emptied, after restoring its own previous swap.
      const swap = () => {
        for (const record of getTranslationOnlyAnchorState(ticker)?.swaps ?? []) {
          for (const item of record.items) {
            if (item.node.data !== item.translatedValue) continue
            markExtensionDrivenCharacterData(item.node, item.originalValue)
            item.node.data = item.originalValue
          }
        }
        const items = [
          {
            node: words,
            originalValue: words.data,
            translatedValue: `比特币交易价格为${price.data}美元`,
          },
          { node: price, originalValue: price.data, translatedValue: "" },
          { node: unit, originalValue: unit.data, translatedValue: "" },
        ]
        for (const item of items) {
          markExtensionDrivenCharacterData(item.node, item.translatedValue)
          item.node.data = item.translatedValue
        }
        const runNodes = [words, price, unit]
        registerTranslationOnlyAnchorState({
          anchor: ticker,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes,
              expectedRunText: collectTranslationOnlyRunText(runNodes),
              items,
              attributeItems: [],
            },
          ],
        })
      }
      swap()
      await flushWithFakeTimers()
      mockTranslateNodes.mockReset().mockImplementation(async () => swap())

      const changePrice = async (data: string) => {
        price.data = data
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }

      for (const value of ["97,201.10", "96,850.42", "97,004.77", "98,000.00"]) {
        await changePrice(value)
      }
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)
      expect(ticker.textContent).toBe("比特币交易价格为98,000.00美元")

      // Past the cap, each new price moves out of the emptied node into the last
      // translation, rather than sitting after it, and nothing goes to the provider.
      for (const value of ["97,555.55", "96,001.02", "99,999.99", "99,129.29", "98,765.43"]) {
        await changePrice(value)
        expect(ticker.textContent).toBe(`比特币交易价格为${value}美元`)
      }
      await vi.advanceTimersByTimeAsync(120_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

      // The site writes new words over our translation.
      words.data = "Bitcoin falls to "
      await flushWithFakeTimers()
      expect(mockTranslateNodes).toHaveBeenCalledTimes(5)
      expect(ticker.textContent).toBe("比特币交易价格为98,765.43美元")

      manager.stop()
      unregisterTranslationOnlyAnchorState(ticker)
    } finally {
      vi.useRealTimers()
    }
  })

  // React renders `{name} said: {message}` as adjacent text nodes, and translationOnly puts
  // the whole translation in the first and blanks the rest.
  const buildMergedRow = (anchor: HTMLElement) => {
    const speaker = document.createTextNode("Alice")
    const said = document.createTextNode(" said: ")
    const message = document.createTextNode("the meeting moved to Friday")
    anchor.append(speaker, said, message)
    return {
      message,
      nodes: [speaker, said, message],
      translations: ["爱丽丝说：会议改到周五", "", ""],
    }
  }

  for (const { name, build, shown } of [
    {
      // The translation shows the price as the site wrote it, so past the number cap the new
      // price would be written into it. A refusal takes it down all the same.
      name: "a number changes in a run the swap merged into its first node",
      build: (anchor: HTMLElement) => {
        const words = document.createTextNode("Bitcoin trades at ")
        const price = document.createTextNode("97,123.45")
        const unit = document.createTextNode(" dollars")
        anchor.append(words, price, unit)
        return {
          runNodes: [words, price, unit] as ChildNode[],
          textNodes: [words, price, unit],
          translations: ["比特币交易价格为97,123.45美元", "", ""],
          change: () => {
            price.data = "92,105.05"
          },
        }
      },
      shown: "Bitcoin trades at 92,105.05 dollars",
    },
    {
      name: "the site re-mounts a price the swap left as written",
      build: (anchor: HTMLElement) => {
        const words = document.createTextNode("Bitcoin trades at ")
        const span = document.createElement("span")
        span.textContent = "97,123.45"
        const unit = document.createTextNode(" dollars")
        anchor.append(words, span, unit)
        return {
          runNodes: [words, span, unit] as ChildNode[],
          textNodes: [words, span.firstChild as Text, unit],
          translations: ["比特币交易价格为", "97,123.45", " 美元"],
          change: () => {
            const next = document.createElement("span")
            next.textContent = "98,000.00"
            span.replaceWith(next)
          },
        }
      },
      shown: "Bitcoin trades at 98,000.00 dollars",
    },
    {
      name: "the site replaces a node the swap blanked",
      build: (anchor: HTMLElement) => {
        const { message, nodes, translations } = buildMergedRow(anchor)
        return {
          runNodes: nodes as ChildNode[],
          textNodes: nodes,
          translations,
          change: () => {
            anchor.replaceChild(document.createTextNode("lunch is ready in the kitchen"), message)
          },
        }
      },
      shown: "Alice said: lunch is ready in the kitchen",
    },
    {
      name: "the site rewrites the words of a node the swap blanked",
      build: (anchor: HTMLElement) => {
        const { message, nodes, translations } = buildMergedRow(anchor)
        return {
          runNodes: nodes as ChildNode[],
          textNodes: nodes,
          translations,
          change: () => {
            message.data = "lunch is ready in the kitchen"
          },
        }
      },
      shown: "Alice said: lunch is ready in the kitchen",
    },
  ]) {
    it(`while Built-in AI refuses, shows the site's text and sends nothing when ${name}`, async () => {
      vi.useFakeTimers()
      const flushWithFakeTimers = async (rounds = 4) => {
        for (let i = 0; i < rounds; i++) {
          await Promise.resolve()
          await vi.advanceTimersByTimeAsync(0)
          await Promise.resolve()
        }
      }
      mockGetLocalConfig.mockResolvedValue(
        onBuiltInAi({
          ...DEFAULT_CONFIG,
          pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
        }),
      )
      document.body.innerHTML = `<p id="anchor"></p>`
      const anchor = document.getElementById("anchor") as HTMLElement
      const { runNodes, textNodes, translations, change } = build(anchor)
      const visibilityState = vi.spyOn(document, "visibilityState", "get")
      const manager = new PageTranslationManager()

      try {
        await manager.start()
        await flushWithFakeTimers()

        const items = textNodes.map((node, index) => ({
          node,
          originalValue: node.data,
          translatedValue: translations[index]!,
        }))
        for (const item of items) {
          markExtensionDrivenCharacterData(item.node, item.translatedValue)
          item.node.data = item.translatedValue
        }
        registerTranslationOnlyAnchorState({
          anchor,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes,
              expectedRunText: collectTranslationOnlyRunText(runNodes),
              items,
              attributeItems: [],
            },
          ],
        })
        await flushWithFakeTimers()
        mockTranslateNodes.mockReset().mockResolvedValue(undefined)

        reportPageTranslationRequestFailed(
          Object.assign(new Error("x"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
        )
        change()
        await flushWithFakeTimers()

        expect(mockTranslateNodes).not.toHaveBeenCalled()
        expect(anchor.textContent).toBe(shown)

        // Back in the tab, the paragraph goes once, whole.
        for (const state of ["hidden", "visible"] as const) {
          visibilityState.mockReturnValue(state)
          document.dispatchEvent(new Event("visibilitychange"))
          await flushWithFakeTimers()
        }
        expect(mockTranslateNodes).toHaveBeenCalledOnce()
        expect(mockTranslateNodes.mock.calls[0]![0]).toEqual([anchor])
      } finally {
        visibilityState.mockRestore()
        manager.stop()
        unregisterTranslationOnlyAnchorState(anchor)
        vi.useRealTimers()
      }
    })
  }

  for (const { name, translate, shown, callsPastCap } of [
    {
      name: "puts the new number into a single-node translationOnly translation at the cap",
      translate: (text: string) => `${text.match(/\d+/)![0]}分钟前更新`,
      shown: (minutes: number) => `${minutes}分钟前更新`,
      callsPastCap: 4,
    },
    {
      name: "leaves the site's text when the translation doesn't show the number as written",
      translate: () => "十几分钟前更新",
      shown: (minutes: number) => `Updated ${minutes} minutes ago`,
      // The source shows no translation, so it goes again a minute after its last pass.
      callsPastCap: 5,
    },
  ]) {
    it(`single text node: ${name}`, async () => {
      vi.useFakeTimers()
      const flushWithFakeTimers = async (rounds = 4) => {
        for (let i = 0; i < rounds; i++) {
          await Promise.resolve()
          await vi.advanceTimersByTimeAsync(0)
          await Promise.resolve()
        }
      }
      mockGetLocalConfig.mockResolvedValue({
        ...DEFAULT_CONFIG,
        pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
      })

      try {
        // React keeps a lone string child as one text node and sets its nodeValue.
        document.body.innerHTML = `<p id="clock">Updated 19 minutes ago</p>`
        const clock = document.getElementById("clock") as HTMLElement
        const text = clock.firstChild as Text

        const manager = new PageTranslationManager()
        await manager.start()
        await flushWithFakeTimers()

        const swap = () => {
          for (const record of getTranslationOnlyAnchorState(clock)?.swaps ?? []) {
            for (const item of record.items) {
              if (item.node.data !== item.translatedValue) continue
              markExtensionDrivenCharacterData(item.node, item.originalValue)
              item.node.data = item.originalValue
            }
          }
          const item = {
            node: text,
            originalValue: text.data,
            translatedValue: translate(text.data),
          }
          markExtensionDrivenCharacterData(text, item.translatedValue)
          text.data = item.translatedValue
          registerTranslationOnlyAnchorState({
            anchor: clock,
            attributeAdjustments: [],
            swaps: [
              {
                walkId: "walk-id",
                runNodes: [text],
                expectedRunText: collectTranslationOnlyRunText([text]),
                items: [item],
                attributeItems: [],
              },
            ],
          })
        }
        swap()
        await flushWithFakeTimers()
        mockTranslateNodes.mockReset().mockImplementation(async () => swap())

        const tick = async (minutes: number) => {
          text.data = `Updated ${minutes} minutes ago`
          await flushWithFakeTimers()
          await vi.advanceTimersByTimeAsync(11_000)
          await flushWithFakeTimers()
        }

        for (const minutes of [20, 21, 22, 23]) await tick(minutes)
        expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

        for (const minutes of [24, 25, 26, 27]) {
          await tick(minutes)
          expect(clock.textContent).toBe(shown(minutes))
        }
        await tick(28)
        expect(mockTranslateNodes).toHaveBeenCalledTimes(callsPastCap)

        manager.stop()
        unregisterTranslationOnlyAnchorState(clock)
      } finally {
        vi.useRealTimers()
      }
    })
  }

  it("shows the site's text past the cap when the translation formats the number its own way", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })

    try {
      document.body.innerHTML = `<p id="ticker"></p>`
      const ticker = document.getElementById("ticker") as HTMLElement
      const words = document.createTextNode("Bitcoin trades at ")
      const price = document.createTextNode("97,123.45")
      const unit = document.createTextNode(" dollars")
      ticker.append(words, price, unit)

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      // German writes 97,123.45 as 97.123,45, so the site's number is never in it as written.
      const swap = () => {
        for (const record of getTranslationOnlyAnchorState(ticker)?.swaps ?? []) {
          for (const item of record.items) {
            if (item.node.data !== item.translatedValue) continue
            markExtensionDrivenCharacterData(item.node, item.originalValue)
            item.node.data = item.originalValue
          }
        }
        const german = price.data.replace(/[.,]/g, (mark) => (mark === "," ? "." : ","))
        const items = [
          {
            node: words,
            originalValue: words.data,
            translatedValue: `Bitcoin wird bei ${german} Dollar gehandelt`,
          },
          { node: price, originalValue: price.data, translatedValue: "" },
          { node: unit, originalValue: unit.data, translatedValue: "" },
        ]
        for (const item of items) {
          markExtensionDrivenCharacterData(item.node, item.translatedValue)
          item.node.data = item.translatedValue
        }
        const runNodes = [words, price, unit]
        registerTranslationOnlyAnchorState({
          anchor: ticker,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes,
              expectedRunText: collectTranslationOnlyRunText(runNodes),
              items,
              attributeItems: [],
            },
          ],
        })
      }
      swap()
      await flushWithFakeTimers()
      mockTranslateNodes.mockReset().mockImplementation(async () => swap())

      const changePrice = async (data: string) => {
        price.data = data
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }

      for (const value of ["97,201.10", "96,850.42", "97,004.77", "98,000.00"]) {
        await changePrice(value)
      }
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

      // Past the cap, rather than the old sentence with the live price after it.
      for (const value of ["97,555.55", "96,001.02", "99,999.99"]) {
        await changePrice(value)
        expect(ticker.textContent).toBe(`Bitcoin trades at ${value} dollars`)
      }
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

      manager.stop()
      unregisterTranslationOnlyAnchorState(ticker)
    } finally {
      vi.useRealTimers()
    }
  })

  it("puts a capped translationOnly translation back again after a pass in between", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })

    try {
      document.body.innerHTML = `<p id="ticker">Bitcoin at 100.01 dollars</p>`
      const ticker = document.getElementById("ticker") as HTMLElement
      const text = ticker.firstChild as Text

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      const swap = () => {
        for (const record of getTranslationOnlyAnchorState(ticker)?.swaps ?? []) {
          for (const item of record.items) {
            if (item.node.data !== item.translatedValue) continue
            markExtensionDrivenCharacterData(item.node, item.originalValue)
            item.node.data = item.originalValue
          }
        }
        const item = {
          node: text,
          originalValue: text.data,
          translatedValue: `比特币${text.data.match(/[\d.]+/)![0]}美元`,
        }
        markExtensionDrivenCharacterData(text, item.translatedValue)
        text.data = item.translatedValue
        registerTranslationOnlyAnchorState({
          anchor: ticker,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes: [text],
              expectedRunText: collectTranslationOnlyRunText([text]),
              items: [item],
              attributeItems: [],
            },
          ],
        })
      }
      swap()
      await flushWithFakeTimers()
      mockTranslateNodes.mockReset().mockImplementation(async () => swap())

      const tick = async (value: string) => {
        text.data = `Bitcoin at ${value} dollars`
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }

      for (const value of ["100.02", "100.03", "100.04", "100.05"]) await tick(value)
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

      // A price flickering between two values: back to the last one sent is a new pass.
      await tick("100.06")
      expect(ticker.textContent).toBe("比特币100.06美元")
      await tick("100.05")
      expect(mockTranslateNodes).toHaveBeenCalledTimes(5)
      await tick("100.06")
      expect(ticker.textContent).toBe("比特币100.06美元")
      expect(mockTranslateNodes).toHaveBeenCalledTimes(5)

      manager.stop()
      unregisterTranslationOnlyAnchorState(ticker)
    } finally {
      vi.useRealTimers()
    }
  })

  it("sends nothing more for a capped price it left as written, however the site replaces it", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })

    document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span>97,123.45</span> dollars</p>`
    const ticker = document.getElementById("ticker") as HTMLElement
    const words = ticker.firstChild as Text
    const unit = ticker.lastChild as Text
    const manager = new PageTranslationManager()

    try {
      await manager.start()
      await flushWithFakeTimers()

      // The translation keeps the price as the site wrote it, in its own element.
      const swap = () => {
        for (const record of getTranslationOnlyAnchorState(ticker)?.swaps ?? []) {
          for (const item of record.items) {
            if (item.node.data !== item.translatedValue) continue
            markExtensionDrivenCharacterData(item.node, item.originalValue)
            item.node.data = item.originalValue
          }
        }
        const span = ticker.querySelector("span")!
        const price = span.firstChild as Text
        const items = [
          { node: words, originalValue: words.data, translatedValue: "比特币交易价格为" },
          { node: price, originalValue: price.data, translatedValue: price.data },
          { node: unit, originalValue: unit.data, translatedValue: " 美元" },
        ]
        for (const item of items) {
          markExtensionDrivenCharacterData(item.node, item.translatedValue)
          item.node.data = item.translatedValue
        }
        const runNodes = [words, span, unit]
        registerTranslationOnlyAnchorState({
          anchor: ticker,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes,
              expectedRunText: collectTranslationOnlyRunText(runNodes),
              items,
              attributeItems: [],
            },
          ],
        })
      }
      swap()
      await flushWithFakeTimers()
      mockTranslateNodes.mockReset().mockImplementation(async () => swap())

      const afterChange = async (change: () => void) => {
        change()
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }
      // Vue sets textContent on the span, which replaces its text node.
      const setText = (value: string) =>
        afterChange(() => {
          ticker.querySelector("span")!.textContent = value
        })

      for (const value of ["97,201.10", "96,850.42", "97,004.77", "98,000.00"]) {
        await setText(value)
      }
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

      await setText("97,555.55")
      expect(ticker.textContent).toBe("比特币交易价格为97,555.55 美元")

      // React re-mounts a keyed span whole.
      await afterChange(() => {
        const next = document.createElement("span")
        next.textContent = "96,001.02"
        ticker.querySelector("span")!.replaceWith(next)
      })
      expect(ticker.textContent).toBe("比特币交易价格为96,001.02 美元")

      // Nothing of ours went with either node, so the source still shows its translation
      // and no retry is due.
      await vi.advanceTimersByTimeAsync(120_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)
    } finally {
      manager.stop()
      unregisterTranslationOnlyAnchorState(ticker)
      vi.useRealTimers()
    }
  })

  it("sends a capped source again on a timer when its swap lacks words the site has added", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })

    document.body.innerHTML = `<p id="ticker">Bitcoin trades at <span>97,123.45</span> dollars</p>`
    const ticker = document.getElementById("ticker") as HTMLElement
    const words = ticker.firstChild as Text
    const price = ticker.querySelector("span")!.firstChild as Text
    const unit = ticker.lastChild as Text
    const manager = new PageTranslationManager()

    try {
      await manager.start()
      await flushWithFakeTimers()

      // What a pass does before its request: the nodes that hold the swap go back.
      const restore = () => {
        for (const record of getTranslationOnlyAnchorState(ticker)?.swaps ?? []) {
          for (const item of record.items) {
            if (item.node.data !== item.translatedValue) continue
            markExtensionDrivenCharacterData(item.node, item.originalValue)
            item.node.data = item.originalValue
          }
        }
      }
      // The translation keeps the price as the site wrote it, in its own element.
      const swap = () => {
        restore()
        const items = [
          { node: words, originalValue: words.data, translatedValue: "比特币交易价格为" },
          { node: price, originalValue: price.data, translatedValue: price.data },
          { node: unit, originalValue: unit.data, translatedValue: " 美元" },
        ]
        for (const item of items) {
          markExtensionDrivenCharacterData(item.node, item.translatedValue)
          item.node.data = item.translatedValue
        }
        const runNodes = [words, price.parentElement!, unit]
        registerTranslationOnlyAnchorState({
          anchor: ticker,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes,
              expectedRunText: collectTranslationOnlyRunText(runNodes),
              items,
              attributeItems: [],
            },
          ],
        })
      }
      swap()
      await flushWithFakeTimers()
      mockTranslateNodes.mockReset().mockImplementation(async () => swap())

      const setPrice = async (data: string) => {
        price.data = data
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }
      for (const value of ["97,201.10", "96,850.42", "97,004.77", "98,000.00"]) {
        await setPrice(value)
      }
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)

      // The pass for the new words is lost after it put the originals back: the swap from
      // before stays registered.
      mockTranslateNodes.mockImplementationOnce(async () => restore())
      await setPrice("98,000.01 (record high)")
      expect(mockTranslateNodes).toHaveBeenCalledTimes(5)

      // Only the price differs from the text that pass sent, so the cap leaves the source
      // alone, with the swap back around the words it doesn't have.
      await setPrice("99,999.99 (record high)")
      expect(ticker.textContent).toBe("比特币交易价格为99,999.99 (record high) 美元")
      expect(mockTranslateNodes).toHaveBeenCalledTimes(5)

      // It goes again a minute after that pass, though the price has stopped changing.
      await vi.advanceTimersByTimeAsync(37_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodes).toHaveBeenCalledTimes(5)
      await vi.advanceTimersByTimeAsync(1_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodes).toHaveBeenCalledTimes(6)
    } finally {
      manager.stop()
      unregisterTranslationOnlyAnchorState(ticker)
      vi.useRealTimers()
    }
  })

  it("puts a capped swap back for the same text only as often as the retranslation budget allows", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    mockGetLocalConfig.mockResolvedValue({
      ...DEFAULT_CONFIG,
      pageTranslation: { ...DEFAULT_CONFIG.pageTranslation, mode: "translationOnly" },
    })

    document.body.innerHTML = `<p id="clock">Updated 19 minutes ago</p>`
    const clock = document.getElementById("clock") as HTMLElement
    const text = clock.firstChild as Text
    const manager = new PageTranslationManager()

    try {
      await manager.start()
      await flushWithFakeTimers()

      const swap = () => {
        for (const record of getTranslationOnlyAnchorState(clock)?.swaps ?? []) {
          for (const item of record.items) {
            if (item.node.data !== item.translatedValue) continue
            markExtensionDrivenCharacterData(item.node, item.originalValue)
            item.node.data = item.originalValue
          }
        }
        const item = {
          node: text,
          originalValue: text.data,
          translatedValue: `${text.data.match(/\d+/)![0]}分钟前更新`,
        }
        markExtensionDrivenCharacterData(text, item.translatedValue)
        text.data = item.translatedValue
        registerTranslationOnlyAnchorState({
          anchor: clock,
          attributeAdjustments: [],
          swaps: [
            {
              walkId: "walk-id",
              runNodes: [text],
              expectedRunText: collectTranslationOnlyRunText([text]),
              items: [item],
              attributeItems: [],
            },
          ],
        })
      }
      swap()
      await flushWithFakeTimers()
      mockTranslateNodes.mockReset().mockImplementation(async () => swap())

      const tick = async (minutes: number) => {
        text.data = `Updated ${minutes} minutes ago`
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }
      for (const minutes of [20, 21, 22, 23]) await tick(minutes)
      await tick(24)
      expect(clock.textContent).toBe("24分钟前更新")

      // A script that undoes our write the moment it lands: six times a window, as passes
      // are, then its text stays.
      const undo = async () => {
        text.data = "Updated 24 minutes ago"
        await flushWithFakeTimers()
      }
      for (let restores = 1; restores <= 6; restores++) {
        await undo()
        expect(clock.textContent).toBe("24分钟前更新")
      }
      await undo()
      expect(clock.textContent).toBe("Updated 24 minutes ago")

      // The next window allows it again.
      await vi.advanceTimersByTimeAsync(11_000)
      await undo()
      expect(clock.textContent).toBe("24分钟前更新")
      expect(mockTranslateNodes).toHaveBeenCalledTimes(4)
    } finally {
      manager.stop()
      unregisterTranslationOnlyAnchorState(clock)
      vi.useRealTimers()
    }
  })

  it("keeps following a source whose last pass was overtaken at the number cap", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }

    try {
      document.body.innerHTML = `
        <p id="ticker">Bitcoin trades at <span id="price">97,123.45</span> dollars</p>
      `

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      const ticker = document.getElementById("ticker") as HTMLElement
      const words = ticker.firstChild as Text
      const price = document.getElementById("price")!.firstChild as Text
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      ticker.append(wrapper)
      const state: BilingualTranslationState = {
        layoutSource: ticker,
        sourceTextContent: "never matches",
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: null,
      }
      registerBilingualTranslationState(state)
      await flushWithFakeTimers()
      mockTranslateNodesBilingualMode.mockClear()

      // The last pass the cap allows is overtaken by a newer price, and its response
      // drops the wrapper and the state, as a stale response does. Later passes land.
      mockTranslateNodesBilingualMode.mockImplementation(async () => {
        const call = mockTranslateNodesBilingualMode.mock.calls.length
        if (call === 4) {
          price.data = "98,111.11"
          await flushWithFakeTimers(2)
          markExtensionDrivenNodeRemoval(wrapper)
          wrapper.remove()
          unregisterBilingualTranslationState(state)
        } else if (call > 4) {
          const landed = wrapper.cloneNode() as HTMLElement
          landed.textContent = `译 ${call}`
          ticker.append(landed)
          registerBilingualTranslationState({
            ...state,
            sourceTextContent: collectSourceTextExcludingWrappers(ticker),
            wrapper: landed,
            wrapperTextContent: landed.textContent,
          })
        }
      })

      const change = async (node: Text, data: string) => {
        node.data = data
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }

      for (const value of ["97,201.10", "96,850.42", "-1,004.77", "98,000.00"]) {
        await change(price, value)
      }
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)

      // It shows no translation, so it goes again a minute after its last pass, though
      // the price has stopped changing by then,
      await change(price, "97,555.55")
      await vi.advanceTimersByTimeAsync(37_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)
      await vi.advanceTimersByTimeAsync(1_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(5)
      expect(ticker.textContent).toContain("译 5")

      // and keeps that translation while only its numbers change.
      await change(price, "97,555.61")
      await vi.advanceTimersByTimeAsync(60_000)
      await change(price, "97,555.62")
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(5)

      await change(words, "Bitcoin falls to ")
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(6)

      manager.stop()
      unregisterBilingualTranslationState(getBilingualTranslationStateForSource(ticker)!)
    } finally {
      vi.useRealTimers()
    }
  })

  it("puts back the translation a textContent rewrite takes out at the number cap", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }

    try {
      document.body.innerHTML = `<p id="status"><span id="badge">Updated 11 minutes ago</span></p>`

      const manager = new PageTranslationManager()
      await manager.start()
      await flushWithFakeTimers()

      const status = document.getElementById("status") as HTMLElement
      const badge = document.getElementById("badge") as HTMLElement
      // Each pass swaps in a finished wrapper for the text it was sent, inside the source's
      // only child, as the real one does for a single block.
      const translate = () => {
        const previous = getBilingualTranslationStateForSource(status)
        if (previous) {
          unregisterBilingualTranslationState(previous)
          if (previous.wrapper?.isConnected) {
            markExtensionDrivenNodeRemoval(previous.wrapper)
            previous.wrapper.remove()
          }
        }
        const text = collectSourceTextExcludingWrappers(status)
        const wrapper = document.createElement("span")
        wrapper.className = "notranslate read-frog-translated-content-wrapper"
        wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
        wrapper.textContent = `译:${text}`
        badge.append(wrapper)
        registerBilingualTranslationState({
          layoutSource: status,
          sourceTextContent: text,
          status: "active",
          walkId: "walk-id",
          wrapper,
          wrapperTextContent: wrapper.textContent,
        })
      }
      translate()
      await flushWithFakeTimers()
      mockTranslateNodesBilingualMode.mockReset().mockImplementation(async () => translate())

      // React and Vue set textContent on an element whose only child is a string, which
      // takes our wrapper out on every update.
      const rerender = async (text: string) => {
        badge.textContent = text
        await flushWithFakeTimers()
        await vi.advanceTimersByTimeAsync(11_000)
        await flushWithFakeTimers()
      }

      for (const minutes of [12, 13, 14, 15]) {
        await rerender(`Updated ${minutes} minutes ago`)
      }
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)
      expect(status.textContent).toBe("Updated 15 minutes ago译:Updated 15 minutes ago")

      // Past the cap, well over a minute of rewrites puts back the last translation, in the
      // element the site rewrote.
      for (const minutes of [16, 17, 18, 19, 20, 21, 22, 23]) {
        await rerender(`Updated ${minutes} minutes ago`)
        expect(badge.textContent).toBe(`Updated ${minutes} minutes ago译:Updated 15 minutes ago`)
      }
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(4)

      // A script that strips it without changing the text doesn't get it put back again:
      // the source shows nothing, and its last pass is over a minute old, so it goes once.
      const restored = badge.lastElementChild as HTMLElement
      restored.remove()
      await flushWithFakeTimers()
      expect(restored.isConnected).toBe(false)
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(5)

      await rerender("Posted 23 minutes ago")
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(6)
      expect(status.textContent).toBe("Posted 23 minutes ago译:Posted 23 minutes ago")

      manager.stop()
      unregisterBilingualTranslationState(getBilingualTranslationStateForSource(status)!)
    } finally {
      vi.useRealTimers()
    }
  })

  it("holds changed paragraphs once Built-in AI refuses, until the reader comes back to the tab", async () => {
    vi.useFakeTimers()
    const flushWithFakeTimers = async (rounds = 4) => {
      for (let i = 0; i < rounds; i++) {
        await Promise.resolve()
        await vi.advanceTimersByTimeAsync(0)
        await Promise.resolve()
      }
    }
    const visibilityState = vi.spyOn(document, "visibilityState", "get")
    const switchTab = async (state: DocumentVisibilityState) => {
      visibilityState.mockReturnValue(state)
      document.dispatchEvent(new Event("visibilitychange"))
      await flushWithFakeTimers()
    }
    document.body.innerHTML = `
      <p id="headline"><span id="words">Markets open higher at </span><span id="index">4,100</span></p>
    `
    const headline = document.getElementById("headline") as HTMLElement
    const words = document.getElementById("words")!.firstChild as Text
    const index = document.getElementById("index")!.firstChild as Text
    // Stands in for a pass that landed: a wrapper for the text as it is now.
    const translate = async () => {
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      headline.append(wrapper)
      registerBilingualTranslationState({
        layoutSource: headline,
        sourceTextContent: collectSourceTextExcludingWrappers(headline),
        status: "active",
        walkId: "walk-id",
        wrapper,
        wrapperTextContent: null,
      })
      await flushWithFakeTimers()
      return wrapper
    }
    mockGetLocalConfig.mockResolvedValue(onBuiltInAi())
    const manager = new PageTranslationManager()

    try {
      await manager.start()
      await flushWithFakeTimers()
      const wrapper = await translate()
      mockTranslateNodesBilingualMode.mockClear()

      // The credit runs out: another paragraph's request is refused.
      reportPageTranslationRequestFailed(
        Object.assign(new Error("x"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
      )
      expect(mockPromptForBuiltInAiRefusal).toHaveBeenCalledOnce()

      // Any change takes the translation down and sends nothing, a new number included.
      index.data = "4,120"
      await flushWithFakeTimers()
      await vi.advanceTimersByTimeAsync(30_000)
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()
      expect(wrapper.isConnected).toBe(false)

      // Back from upgrading in another tab, the held paragraph goes.
      await switchTab("hidden")
      expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()
      await switchTab("visible")
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledOnce()
      expect(mockTranslateNodesBilingualMode.mock.calls[0]![0]).toEqual([headline])

      // Refused again, it holds again; a new session starts without the hold.
      reportPageTranslationRequestFailed(
        Object.assign(new Error("x"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
      )
      await translate()
      words.data = "Markets close flat at "
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledOnce()

      manager.stop()
      await manager.start()
      await flushWithFakeTimers()
      await translate()
      words.data = "Markets reopen at "
      await flushWithFakeTimers()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledTimes(2)
    } finally {
      visibilityState.mockRestore()
      manager.stop()
      const state = getBilingualTranslationStateForSource(headline)
      if (state) unregisterBilingualTranslationState(state)
      vi.useRealTimers()
    }
  })

  it("takes down a virtual group's translations once it changes while Built-in AI refuses", async () => {
    document.body.innerHTML = `<div id="post"><span>First paragraph</span><span>Second paragraph</span></div>`

    mockGetLocalConfig.mockResolvedValue(onBuiltInAi())
    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const post = document.getElementById("post") as HTMLElement
    const group: VirtualParagraphGroup = {
      id: "virtual-group",
      walkId: "walk-id",
      status: "active",
      layoutSource: post,
      wrappers: new Set(),
      splitRecords: [],
      sourceSnapshots: [...post.childNodes].map((node) => ({
        source: node as Text | HTMLElement,
        parent: post,
        value: node.textContent ?? "",
      })),
      sourceTextContent: post.textContent ?? "",
      wrapperPlacements: new Map(),
    }
    for (const span of [...post.children]) {
      const wrapper = document.createElement("span")
      wrapper.className = "notranslate read-frog-translated-content-wrapper"
      wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
      wrapper.textContent = "译文"
      span.after(wrapper)
      group.wrappers.add(wrapper)
    }
    registerVirtualParagraphGroup(group)
    markVirtualParagraphGroupInserted(group)
    await flushDomUpdates()
    mockTranslateNodesBilingualMode.mockClear()

    try {
      reportPageTranslationRequestFailed(
        Object.assign(new Error("x"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
      )
      ;(post.firstElementChild!.firstChild as Text).data = "Completely different words"
      await flushDomUpdates()

      expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()
      expect(post.querySelectorAll(".read-frog-translated-content-wrapper")).toHaveLength(0)
      expect(group.status).toBe("disposed")
    } finally {
      unregisterVirtualParagraphGroup(group)
      manager.stop()
    }
  })

  it("does not walk an addition inside a paragraph a refusal holds as its own unit (#2185)", async () => {
    document.body.innerHTML = `<p id="row">Alice: hello</p>`

    mockGetLocalConfig.mockResolvedValue(onBuiltInAi())
    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]!
    const row = document.getElementById("row") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    wrapper.setAttribute("data-read-frog-translation-mode", "bilingual")
    wrapper.append("译文")
    row.append(wrapper)
    const state: BilingualTranslationState = {
      layoutSource: row,
      sourceTextContent: "Alice: hello",
      status: "active",
      walkId: "walk-id",
      wrapper,
      wrapperTextContent: "译文",
    }
    registerBilingualTranslationState(state)
    await flushDomUpdates()
    observer.observe.mockClear()
    mockWalkAndLabelElement.mockClear()
    mockTranslateNodesBilingualMode.mockClear()
    const visibilityState = vi.spyOn(document, "visibilityState", "get")

    try {
      reportPageTranslationRequestFailed(
        Object.assign(new Error("x"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
      )
      ;(row.firstChild as Text).data = "Bob: goodbye"
      await flushDomUpdates()
      expect(wrapper.isConnected).toBe(false)

      const inserted = document.createElement("span")
      inserted.textContent = " and see you soon"
      row.append(inserted)
      await flushDomUpdates()

      expect(observer.observe).not.toHaveBeenCalledWith(inserted)
      expect(mockWalkAndLabelElement.mock.calls.some(([element]) => element === inserted)).toBe(
        false,
      )
      expect(mockTranslateNodesBilingualMode).not.toHaveBeenCalled()

      // Back in the tab, the row goes as one unit.
      visibilityState.mockReturnValue("hidden")
      document.dispatchEvent(new Event("visibilitychange"))
      visibilityState.mockReturnValue("visible")
      document.dispatchEvent(new Event("visibilitychange"))
      await flushDomUpdates()
      expect(mockTranslateNodesBilingualMode).toHaveBeenCalledExactlyOnceWith(
        [row],
        "walk-id",
        onBuiltInAi(),
      )
    } finally {
      visibilityState.mockRestore()
      unregisterBilingualTranslationState(state)
      manager.stop()
    }
  })

  it("unmounts the error-UI React root when the site removes an ancestor of our wrapper (#1831)", async () => {
    document.body.innerHTML = `
      <div id="comment"><p id="tweet"><span id="source">Original content</span></p></div>
    `

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const comment = document.getElementById("comment") as HTMLElement
    const tweet = document.getElementById("tweet") as HTMLElement
    const wrapper = document.createElement("span")
    wrapper.className = "notranslate read-frog-translated-content-wrapper"
    const errorHost = document.createElement("div")
    errorHost.className = "read-frog-react-shadow-host"
    const cleanupSpy = vi.fn<() => void>()
    ;(errorHost as any).__reactShadowContainerCleanup = cleanupSpy
    wrapper.append(errorHost)
    tweet.append(wrapper)
    await flushDomUpdates()

    // Site-driven removal of the whole comment subtree.
    comment.remove()
    await flushDomUpdates()

    expect(cleanupSpy).toHaveBeenCalledTimes(1)

    // Idempotent on a duplicate delivery of the same removal.
    ;(manager as any).cleanupDetachedTranslationArtifacts([comment])
    expect(cleanupSpy).toHaveBeenCalledTimes(1)

    manager.stop()
  })

  it("does not accumulate mutation observers when a shadow-root element is re-added (#1831)", async () => {
    const host = document.createElement("div")
    host.id = "shadow-host"
    const shadowRoot = host.attachShadow({ mode: "open" })
    const shadowChild = document.createElement("div")
    shadowChild.innerHTML = "<p>Shadow paragraph</p>"
    shadowRoot.append(shadowChild)
    document.body.append(host)

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observerCountAfterStart = (manager as any).mutationObservers.length
    expect(observerCountAfterStart).toBeGreaterThan(0)

    for (let i = 0; i < 5; i++) {
      host.remove()
      await flushDomUpdates()
      document.body.append(host)
      await flushDomUpdates()
    }

    expect((manager as any).mutationObservers.length).toBe(observerCountAfterStart)

    manager.stop()
  })

  /**
   * A shadow host whose top-level `#panel` its own state hides, the way
   * `:host([expanded])` or `:host(.collapsed)` CSS does: nothing on the panel
   * changes when it is shown or hidden.
   */
  function mountHostStatePanel(isHidden: (host: HTMLElement) => boolean) {
    const host = document.createElement("div")
    const shadowRoot = host.attachShadow({ mode: "open" })
    shadowRoot.innerHTML = `<div id="panel"><p id="existing">Existing reply</p></div>`
    document.body.append(host)
    const isBlocked = (element: HTMLElement) =>
      isBlockedForTraversal(element) || (element.id === "panel" && isHidden(host))
    mockIsDontWalkIntoAndDontTranslateAsChildElement.mockImplementation(isBlocked)
    mockHasNoWalkAncestor.mockImplementation((element: HTMLElement) => {
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (isBlocked(parent)) return true
      }
      return false
    })
    return {
      host,
      panel: shadowRoot.getElementById("panel") as HTMLElement,
      existing: shadowRoot.getElementById("existing") as HTMLElement,
    }
  }

  it("walks a top-level shadow child its host's state revealed once content changes in it", async () => {
    const { host, panel, existing } = mountHostStatePanel(
      (panelHost) => !panelHost.hasAttribute("expanded"),
    )
    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()
    const observer = intersectionObservers[0]!

    try {
      expect(observer.observe).not.toHaveBeenCalledWith(existing)
      // Not an observed attribute, so revealing the panel itself is unseen.
      host.setAttribute("expanded", "")
      const reply = document.createElement("p")
      reply.textContent = "New reply"
      panel.append(reply)
      await flushDomUpdates()
      expect(observer.observe).toHaveBeenCalledWith(existing)
      expect(observer.observe).toHaveBeenCalledWith(reply)
    } finally {
      manager.stop()
    }
  })

  it("translates what was added to a top-level shadow child while its host's state hid it", async () => {
    const { host, panel } = mountHostStatePanel((panelHost) =>
      panelHost.classList.contains("collapsed"),
    )
    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()
    const observer = intersectionObservers[0]!

    try {
      host.classList.add("collapsed")
      await flushDomUpdates()
      const reply = document.createElement("p")
      reply.textContent = "Reply added while collapsed"
      panel.append(reply)
      await flushDomUpdates()
      expect(observer.observe).not.toHaveBeenCalledWith(reply)

      host.classList.remove("collapsed")
      await flushDomUpdates()
      expect(observer.observe).toHaveBeenCalledWith(reply)
    } finally {
      manager.stop()
    }
  })

  it("walks what a shadow root renders in place of the children it had when walked (#2663)", async () => {
    // Bilibili's <bili-comments> renders a spinner first, then swaps its
    // shadow root's children for the comment list once the comments load.
    const host = document.createElement("div")
    const shadowRoot = host.attachShadow({ mode: "open" })
    const spinner = document.createElement("div")
    spinner.id = "spinner"
    shadowRoot.append(spinner)
    document.body.append(host)

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()
    const observer = intersectionObservers[0]!

    try {
      const contents = document.createElement("div")
      contents.innerHTML = `<p id="first-comment">First comment</p>`
      shadowRoot.replaceChildren(contents)
      await flushDomUpdates()
      expect(observer.observe).toHaveBeenCalledWith(shadowRoot.getElementById("first-comment"))

      const laterComment = document.createElement("p")
      laterComment.textContent = "Comment loaded on scroll"
      contents.append(laterComment)
      await flushDomUpdates()
      expect(observer.observe).toHaveBeenCalledWith(laterComment)
    } finally {
      manager.stop()
    }
  })

  it("observes a paragraph inside a shadow root as one unit, not also its inline children", async () => {
    // Bilibili's <bili-rich-text>: the comment's text sits in a span inside
    // the paragraph. Both get the paragraph label; only the outer one is a unit.
    const host = document.createElement("div")
    host.attachShadow({
      mode: "open",
    }).innerHTML = `<p id="comment"><span id="comment-text">Shadow comment</span></p>`
    document.body.append(host)

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    try {
      const shadowRoot = host.shadowRoot!
      const observer = intersectionObservers[0]!
      expect(observer.observe).toHaveBeenCalledWith(shadowRoot.getElementById("comment"))
      expect(observer.observe).not.toHaveBeenCalledWith(shadowRoot.getElementById("comment-text"))
    } finally {
      manager.stop()
    }
  })

  it("splits a pure-container giant into its descendant paragraphs (#1881)", async () => {
    // docs.docker.com regression shape: one flat container labeled as a
    // paragraph spanning the whole document, with real paragraphs nested
    // inside. Built via DOM APIs — the HTML parser refuses nested <p>.
    // The container owns NO direct text, which is what makes the split
    // lossless — measured on the real page, its <article>'s own text is 0
    // chars. (An earlier version of this fixture appended a direct text node,
    // which the real page does not have and which the split would strand.)
    const giant = document.createElement("p")
    giant.id = "giant"
    const inner1 = document.createElement("p")
    inner1.id = "inner1"
    inner1.textContent = "Nested paragraph one"
    const inner2 = document.createElement("p")
    inner2.id = "inner2"
    inner2.textContent = "Nested paragraph two"
    giant.append(inner1, inner2)

    const unsplittable = document.createElement("p")
    unsplittable.id = "unsplittable"
    unsplittable.textContent = "One enormous paragraph without nested paragraphs"

    document.body.append(giant, unsplittable)
    // jsdom rects default to 0 — mark only the giants as taller than the
    // split cap (3 viewports).
    const tall = { height: 200_000 } as DOMRect
    giant.getBoundingClientRect = () => tall
    unsplittable.getBoundingClientRect = () => tall

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observer = intersectionObservers[0]
    const observed = observer!.observe.mock.calls.map((call) => call[0])
    // The giant is split: its nested paragraphs are observed individually.
    expect(observed).toContain(inner1)
    expect(observed).toContain(inner2)
    expect(observed).not.toContain(giant)
    // A giant with no nested paragraphs cannot be split — observed whole.
    expect(observed).toContain(unsplittable)

    manager.stop()
  })

  it("splits a giant into the paragraphs of a shadow root inside it, not also their inline children", async () => {
    const giant = document.createElement("p")
    const inner = document.createElement("p")
    inner.textContent = "Nested paragraph"
    const host = document.createElement("div")
    host.attachShadow({
      mode: "open",
    }).innerHTML = `<p id="comment"><span id="comment-text">Shadow comment</span></p>`
    giant.append(inner, host)
    document.body.append(giant)
    giant.getBoundingClientRect = () => ({ height: 200_000 }) as DOMRect

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    try {
      const shadowRoot = host.shadowRoot!
      const observed = intersectionObservers[0]!.observe.mock.calls.map((call) => call[0])
      expect(observed).not.toContain(giant)
      expect(observed).toContain(inner)
      expect(observed).toContain(shadowRoot.getElementById("comment"))
      expect(observed).not.toContain(shadowRoot.getElementById("comment-text"))
    } finally {
      manager.stop()
    }
  })

  it("refuses to split a giant that owns prose beside block children", async () => {
    // Blogger / paulgraham.com shape: the container's own bare text IS the
    // article and the labeled descendants are incidental fragments. Splitting
    // here observed only the fragments and stranded 92% of the post.
    const flow = document.createElement("p")
    flow.id = "flow"
    const strayInner = document.createElement("p")
    strayInner.id = "strayInner"
    strayInner.textContent = "an incidental fragment"
    flow.append("bare sentence one, which is the actual article", strayInner)
    flow.append("bare sentence two, also the actual article")
    document.body.append(flow)
    flow.getBoundingClientRect = () => ({ height: 200_000 }) as DOMRect

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observed = intersectionObservers[0]!.observe.mock.calls.map((call) => call[0])
    // Observed whole, so the translate path re-segments it into runs and the
    // bare sentences are translated instead of dropped.
    expect(observed).toContain(flow)
    expect(observed).not.toContain(strayInner)

    manager.stop()
  })

  it("still splits a giant that owns prose but has no block child", async () => {
    // Without a block-labeled child the translate path takes its single-node
    // branch, so observing whole would ship the entire container as ONE
    // request. Lossy-but-gated beats one doomed payload.
    const flow = document.createElement("p")
    flow.id = "flow"
    const inlinePara = document.createElement("span")
    inlinePara.id = "inlinePara"
    inlinePara.textContent = "an inline fragment"
    inlinePara.setAttribute("data-read-frog-paragraph", "")
    inlinePara.setAttribute("data-read-frog-inline-node", "")
    flow.append("bare sentence one", inlinePara, "bare sentence two")
    document.body.append(flow)
    flow.getBoundingClientRect = () => ({ height: 200_000 }) as DOMRect

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observed = intersectionObservers[0]!.observe.mock.calls.map((call) => call[0])
    expect(observed).toContain(inlinePara)
    expect(observed).not.toContain(flow)

    manager.stop()
  })

  it("still splits a giant whose split already yields many units", async () => {
    // Safety valve: above the unit cap, keeping viewport gating beats
    // rescuing the container's own text — refusing would enqueue the whole
    // page at once, which is #1881 verbatim.
    const giant = document.createElement("p")
    giant.id = "giant"
    giant.append("a stray sentence the split will strand")
    const inners: HTMLElement[] = []
    for (let i = 0; i < GIANT_SPLIT_STRANDED_TEXT_MAX_UNITS + 1; i++) {
      const inner = document.createElement("p")
      inner.textContent = `Nested paragraph ${i}`
      inners.push(inner)
      giant.append(inner)
    }
    document.body.append(giant)
    giant.getBoundingClientRect = () => ({ height: 200_000 }) as DOMRect

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observed = intersectionObservers[0]!.observe.mock.calls.map((call) => call[0])
    expect(observed).not.toContain(giant)
    expect(observed).toContain(inners[0])

    manager.stop()
  })

  it("never refuses to split <body>", async () => {
    // <body> is force-block and picks up a paragraph label from any stray
    // direct text node. Refusing there would collapse the whole document into
    // one observed unit. The mock walk only labels <p>, so label body the way
    // the real walker would.
    const real = document.createElement("p")
    real.id = "real"
    real.textContent = "Real paragraph"
    document.body.append("Loading…", real)
    document.body.setAttribute("data-read-frog-paragraph", "")
    document.body.getBoundingClientRect = () => ({ height: 200_000 }) as DOMRect

    const manager = new PageTranslationManager()
    await manager.start()
    await flushDomUpdates()

    const observed = intersectionObservers[0]!.observe.mock.calls.map((call) => call[0])
    expect(observed).not.toContain(document.body)
    expect(observed).toContain(real)

    manager.stop()
    document.body.removeAttribute("data-read-frog-paragraph")
  })
})
