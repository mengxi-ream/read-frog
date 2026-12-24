// @vitest-environment jsdom
import type { PageMark } from "@read-frog/definitions"
import type { SelectionToolbarTranslateRequestSlice } from "../../selection-toolbar/atoms"
import type { GlossRequest, LoadGloss } from "../provider"
import type { AnalyticsFailureReason } from "@/types/analytics"
import { renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toastManager } from "@/components/ui/base-ui/toast"
import { AnnotationController } from "@/utils/annotate"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { StreamPortError } from "@/utils/content-script/port-streaming"
import { sendMessage } from "@/utils/message"
import { deliverPageToolsRequest } from "@/utils/page-tools"
import { selectionToolbarTranslateRequestAtom } from "../../selection-toolbar/atoms"
import { usePageMarks } from "../use-page-marks"

vi.mock("@/env", () => ({ env: { WXT_OFFICIAL_SITE_ORIGINS: [location.origin] } }))
vi.mock("@/utils/annotate/layer", () => ({
  AnnotationLayer: class {
    set() {}
    delete() {}
    dispose() {}
    scheduleRelayout() {}
  },
}))
vi.mock("@/utils/content-runtime/built-in-ai-prompt", () => ({
  promptForBuiltInAiRefusal: vi.fn<() => Promise<boolean>>(async () => false),
}))
vi.mock("@/utils/message", () => ({ sendMessage: vi.fn<(...args: any[]) => Promise<unknown>>() }))
vi.mock("../../selection-toolbar/atoms", async () => {
  const { atom } = await import("jotai")
  const { DEFAULT_CONFIG: config } = await import("@/utils/constants/config")
  const request: SelectionToolbarTranslateRequestSlice = {
    language: config.language,
    enableAIContentAware: false,
    glossaryEnabled: false,
    customPromptsConfig: config.pageTranslation.customPromptsConfig,
    provider: null,
  }
  return { selectionToolbarTranslateRequestAtom: atom(request) }
})

const FROM_PAGE = { source: "read-frog-page", protocolVersion: 1 } as const
const mark = (id: string): PageMark => ({
  id,
  start: `#${id}`,
  end: `#${id}`,
  highlight: true,
})
const send = (...ids: string[]) =>
  deliverPageToolsRequest({
    ...FROM_PAGE,
    type: "pageMarks",
    data: { marks: ids.map(mark) },
  })
const retry = () => deliverPageToolsRequest({ ...FROM_PAGE, type: "pageRetryMeanings", data: {} })
const settle = async () => await new Promise((resolve) => setTimeout(resolve))

/** The meanings asked for, each answered by the test. */
let asked: Array<{ request: GlossRequest; answer: (v: string | null) => void }>
const loadGloss: LoadGloss = async (request) =>
  await new Promise((resolve) => asked.push({ request, answer: resolve }))
const askedFor = () => asked.map(({ request }) => request.text)
/** What the extension told the page. */
let told: unknown[]
/** The cache of the background, which outlives the page. */
let kept: Map<string, string>
let controller: AnnotationController
const getController = () => controller

const mount = (load: LoadGloss = loadGloss) => {
  const store = createStore()
  const request = store.get(selectionToolbarTranslateRequestAtom)
  const provider: SelectionToolbarTranslateRequestSlice["provider"] = {
    kind: "local",
    id: "google",
    config: DEFAULT_CONFIG.providersConfig.find(({ id }) => id === "google-translate-default")!,
  } as never
  store.set(selectionToolbarTranslateRequestAtom as never, { ...request, provider } as never)
  return renderHook(() => usePageMarks(getController, load), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
}

beforeEach(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  asked = []
  told = []
  kept = new Map()
  controller = new AnnotationController({ removeLabel: "Remove" })
  vi.spyOn(window, "postMessage").mockImplementation((message) => {
    told.push((message as { data: unknown }).data)
  })
  vi.mocked(sendMessage).mockImplementation((async (type: string, data: any) => {
    if (type === "getCachedTranslation") return kept.get(data.hash) ?? null
    if (type === "cacheTranslation") kept.set(data.hash, data.translation)
    return undefined
  }) as never)
})

afterEach(() => {
  controller.dispose()
  Reflect.deleteProperty(Range.prototype, "getClientRects")
  delete window.__READ_FROG_PAGE_TOOLS__
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

/** `words` as a page has them, each in an element of its own, in a paragraph no other test has. */
function renderParagraph(topic: string, words: string[]) {
  document.body.innerHTML = `<p>${topic}: ${words.map((word) => `<span id="${word}">${word}</span>`).join(" and ")}.</p>`
}

describe("the meanings of a page's marks", () => {
  it("are looked up three at a time, and not for a mark gone before its turn", async () => {
    renderParagraph("Limits", ["alpha", "beta", "gamma", "delta", "epsilon"])
    const { unmount } = mount()
    send("alpha", "beta", "gamma", "delta", "epsilon")
    await settle()
    expect(askedFor()).toEqual(["alpha", "beta", "gamma"])
    expect(asked[0]!.request).toMatchObject({
      paragraphs: ["Limits: alpha and beta and gamma and delta and epsilon."],
      sentence: { before: "Limits: ", after: " and beta and gamma and delta and epsilon." },
      surface: "website",
    })

    send("alpha", "beta", "gamma", "epsilon")
    asked[0]!.answer("甲")
    await settle()
    expect(askedFor()).toEqual(["alpha", "beta", "gamma", "epsilon"])
    expect(told).toEqual([{ id: "alpha", meaning: "甲" }])
    for (const { answer } of asked) answer("乙")
    await settle()
    unmount()
  })

  it("failing, say so in one toast, never in a dialog, and are looked up again when the page asks", async () => {
    renderParagraph("Failing", ["alpha", "beta"])
    const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast")
    const { unmount } = mount()
    send("alpha", "beta")
    await settle()
    for (const { request, answer } of asked) {
      request.onFailed(new Error("rate limited"))
      answer(null)
    }
    await settle()

    const [, options] = vi.mocked(promptForBuiltInAiRefusal).mock.calls[0]!
    expect(await options.mayOpenDialog?.("logIn")).toBe(false)
    // The same toast again, not a second one.
    expect(toast.mock.calls.map(([{ id, description }]) => [id, description])).toEqual([
      ["page-marks-failed", "rate limited"],
      ["page-marks-failed", "rate limited"],
    ])
    expect(controller.registry.all().map(({ gloss }) => gloss)).toEqual(["", ""])
    expect(told).toEqual([
      { id: "alpha", meaning: null },
      { id: "beta", meaning: null },
    ])

    asked = []
    retry()
    await settle()
    expect(askedFor()).toEqual(["alpha", "beta"])
    for (const { answer } of asked) answer("甲")
    await settle()
    expect(told.slice(2)).toEqual([
      { id: "alpha", meaning: "甲" },
      { id: "beta", meaning: "甲" },
    ])
    unmount()
  })

  it("refused to a guest are the page's to explain, and those refused for the quota get their toast", async () => {
    renderParagraph("Refused", ["alpha", "beta"])
    const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast")
    const { unmount } = mount()
    send("alpha", "beta")
    await settle()
    const reasons: AnalyticsFailureReason[] = ["auth_required", "quota_exceeded"]
    for (const [at, { request, answer }] of asked.entries()) {
      request.onFailed(new StreamPortError({ message: reasons[at]!, reason: reasons[at] }))
      answer(null)
    }
    await settle()

    expect(told).toEqual([
      { id: "alpha", meaning: null, needsSignIn: true },
      { id: "beta", meaning: null },
    ])
    expect(toast.mock.calls.map(([{ description }]) => description)).toEqual(["quota_exceeded"])
    unmount()
  })
})

it("draws the page's marks again when the UI is mounted again: the page doesn't know they went", async () => {
  renderParagraph("Again", ["alpha"])
  const first = mount()
  send("alpha")
  await settle()
  first.unmount()
  controller.dispose()
  controller = new AnnotationController({ removeLabel: "Supprimer" })

  const second = mount()
  expect(controller.registry.all().map(({ surface }) => surface)).toEqual(["alpha"])
  await settle()
  // The one on its way is waited for, not asked for twice.
  expect(asked).toHaveLength(1)
  asked[0]!.answer("甲")
  await settle()
  expect(controller.registry.all().map(({ gloss }) => gloss)).toEqual(["甲"])
  second.unmount()
})
