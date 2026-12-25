// @vitest-environment jsdom
import type { PageMark } from "@read-frog/definitions"
import type { SelectionToolbarTranslateRequestSlice } from "../../selection-toolbar/atoms"
import type { GlossRequest, LoadGloss } from "../provider"
import type { AnalyticsFailureReason } from "@/types/analytics"
import { act, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toastManager } from "@/components/ui/base-ui/toast"
import { AnnotationController } from "@/utils/annotate"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  closeBuiltInAiPrompt,
  promptForBuiltInAiRefusal,
  useBuiltInAiPrompt,
} from "@/utils/content-runtime/built-in-ai-prompt"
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
vi.mock("@/utils/content-runtime/built-in-ai-prompt", { spy: true })
vi.mock("@/utils/hosted-ai/upgrade-plan", () => ({ getBuiltInAiUpgradePlan: async () => null }))
vi.mock("@/utils/credit-packs", () => ({ canBuyCreditPack: async () => false }))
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
const promptSignIn = () =>
  deliverPageToolsRequest({ ...FROM_PAGE, type: "pagePromptSignIn", data: {} })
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
  const switchProvider = (id: string) => {
    const request = store.get(selectionToolbarTranslateRequestAtom)
    const config = DEFAULT_CONFIG.providersConfig.find((each) => each.id === id)!
    const provider = { kind: "local", id, config }
    store.set(selectionToolbarTranslateRequestAtom as never, { ...request, provider } as never)
  }
  const setTargetLanguage = (targetCode: "ja") => {
    const request = store.get(selectionToolbarTranslateRequestAtom)
    const language = { ...request.language, targetCode }
    store.set(selectionToolbarTranslateRequestAtom as never, { ...request, language } as never)
  }
  switchProvider("google-translate-default")
  const hook = renderHook(() => usePageMarks(getController, load), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  })
  return { ...hook, switchProvider, setTargetLanguage }
}

const refuse = (reason: AnalyticsFailureReason, { request, answer } = asked.at(-1)!) => {
  request.onFailed(new StreamPortError({ message: reason, reason }))
  answer(null)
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

    const [, options] = vi.mocked(promptForBuiltInAiRefusal).mock.lastCall!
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

  it("refused to a guest are the page's to explain, the rest of them unasked", async () => {
    renderParagraph("Refused", ["alpha", "beta", "gamma", "delta", "epsilon"])
    const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast")
    const { unmount } = mount()
    send("alpha", "beta", "gamma", "delta", "epsilon")
    await settle()
    for (const each of asked) refuse("auth_required", each)
    await settle()
    expect(askedFor()).toEqual(["alpha", "beta", "gamma"])
    expect(told).toHaveLength(5)
    for (const id of ["alpha", "beta", "gamma", "delta", "epsilon"]) {
      expect(told).toContainEqual({ id, meaning: null, needsSignIn: true })
    }
    expect(toast).not.toHaveBeenCalled()

    // Signed in since, but with nothing left to use.
    asked = []
    told = []
    retry()
    await settle()
    refuse("quota_exceeded", asked[0])
    await settle()
    expect(told).toEqual([
      { id: "alpha", meaning: null },
      { id: "delta", meaning: null },
      { id: "epsilon", meaning: null },
    ])
    expect(toast.mock.calls.map(([{ description }]) => description)).toEqual(["quota_exceeded"])
    for (const { answer } of asked.slice(1)) answer("乙")
    await settle()
    unmount()
  })

  it("refused for the key say so once, and end the look-ups", async () => {
    renderParagraph("Keys", ["alpha", "beta", "gamma", "delta"])
    const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast")
    const { unmount } = mount()
    send("alpha", "beta", "gamma", "delta")
    await settle()
    for (const each of asked) refuse("provider_auth", each)
    await settle()
    expect(askedFor()).toEqual(["alpha", "beta", "gamma"])
    expect(told).toHaveLength(4)
    expect(toast.mock.calls.map(([{ description }]) => description)).toEqual(["provider_auth"])
    unmount()
  })

  it("say what helps where the extension was updated under the page", async () => {
    renderParagraph("Updated", ["alpha"])
    const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast")
    const { unmount } = mount()
    send("alpha")
    await settle()
    asked[0]!.request.onFailed(new Error("Extension context invalidated."))
    asked[0]!.answer(null)
    await settle()
    expect(toast.mock.calls.map(([{ description }]) => description)).toEqual([
      "translation.extensionContextInvalidated",
    ])
    unmount()
  })

  it("refused to a guest open the sign-in dialog each time the page asks", async () => {
    renderParagraph("Guests", ["alpha"])
    const dialog = renderHook(() => useBuiltInAiPrompt())
    const { unmount } = mount()
    send("alpha")
    await settle()
    refuse("auth_required")
    await settle()
    expect(dialog.result.current).toBeNull()

    for (let time = 0; time < 2; time += 1) {
      await act(async () => promptSignIn())
      expect(dialog.result.current).toMatchObject({
        kind: "logIn",
        feature: "selectionTranslation",
        analyticsFeature: "word_annotation",
        trigger: "user",
      })
      act(() => closeBuiltInAiPrompt())
    }
    unmount()
    dialog.unmount()
  })

  it("refused for the quota ask the reader once, and end the look-ups until something is new", async () => {
    renderParagraph("Spent", ["alpha", "beta", "gamma", "delta", "epsilon"])
    vi.spyOn(toastManager, "add").mockReturnValue("toast")
    vi.mocked(promptForBuiltInAiRefusal).mockClear()
    const { unmount } = mount()
    send("alpha", "beta", "gamma", "delta")
    await settle()
    for (const each of asked) refuse("quota_exceeded", each)
    await settle()
    expect(askedFor()).toEqual(["alpha", "beta", "gamma"])
    expect(told).toHaveLength(4)
    expect(promptForBuiltInAiRefusal).toHaveBeenCalledOnce()

    send("alpha", "beta", "gamma", "delta", "epsilon")
    await settle()
    refuse("quota_exceeded")
    await settle()
    expect(askedFor().slice(3)).toEqual(["epsilon"])
    expect(promptForBuiltInAiRefusal).toHaveBeenCalledTimes(2)

    asked = []
    retry()
    await settle()
    expect(asked).toHaveLength(3)
    for (const each of asked) refuse("quota_exceeded", each)
    await settle()
    expect(promptForBuiltInAiRefusal).toHaveBeenCalledTimes(3)
    unmount()
  })

  it("are kept under the settings they were made with, when those change before their turn", async () => {
    renderParagraph("Languages", ["alpha", "beta", "gamma", "delta"])
    const first = mount()
    send("alpha", "beta", "gamma", "delta")
    await settle()
    first.setTargetLanguage("ja")
    for (const { answer } of asked) answer("中")
    await settle()
    expect(askedFor().slice(3)).toEqual(["delta"])
    asked[3]!.answer("日")
    await settle()
    first.unmount()

    // In the first language again, only the one that has no meaning in it is looked up.
    asked = []
    told = []
    const second = mount()
    await settle()
    expect(askedFor()).toEqual(["delta"])
    asked[0]!.answer("中")
    await settle()
    expect(told).toHaveLength(4)
    second.unmount()
  })

  it("not there yet are looked up again when the provider changes, those on their way too", async () => {
    renderParagraph("Switching", ["alpha", "beta", "gamma"])
    const { unmount, switchProvider } = mount()
    send("alpha", "beta", "gamma")
    await settle()
    asked[0]!.answer("甲")
    refuse("auth_required", asked[1])
    await settle()

    switchProvider("microsoft-translate-default")
    await settle()
    expect(askedFor()).toEqual(["alpha", "beta", "gamma", "beta"])
    refuse("auth_required", asked[2])
    await settle()
    expect(askedFor().slice(4)).toEqual(["gamma"])
    asked[3]!.answer("乙")
    asked[4]!.answer("丙")
    await settle()
    expect(told).toEqual([
      { id: "alpha", meaning: "甲" },
      { id: "beta", meaning: null, needsSignIn: true },
      { id: "beta", meaning: "乙" },
      { id: "gamma", meaning: "丙" },
    ])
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
