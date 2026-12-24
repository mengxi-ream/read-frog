// @vitest-environment jsdom
import type { PageMark } from "@read-frog/definitions"
import type { GlossRequest, LoadGloss } from "../provider"
import type { AnnotationRecord } from "@/utils/annotate"
import { renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toastManager } from "@/components/ui/base-ui/toast"
import { AnnotationController } from "@/utils/annotate"
import { promptForBuiltInAiRefusal } from "@/utils/content-runtime/built-in-ai-prompt"
import { deliverPageToolsRequest } from "@/utils/page-tools"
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
vi.mock("../../selection-toolbar/atoms", async () => {
  const { atom } = await import("jotai")
  return { selectionToolbarTranslateRequestAtom: atom({ provider: null }) }
})
vi.mock("../../selection-toolbar/translate-button/dispatch", () => ({
  checkSelectionTranslateProvider: () => null,
}))

const mark = (id: string): PageMark => ({
  id,
  start: `#${id}`,
  end: `#${id}`,
  highlight: { meaning: null },
})
const send = (...ids: string[]) =>
  deliverPageToolsRequest({
    source: "read-frog-page",
    protocolVersion: 1,
    type: "pageMarks",
    data: { marks: ids.map(mark) },
  })
const settle = async () => await new Promise((resolve) => setTimeout(resolve))

/** The meanings asked for, each answered by the test. */
let asked: Array<{
  record: AnnotationRecord
  request: GlossRequest
  answer: (v: string | null) => void
}>
const loadGloss: LoadGloss = async (record, request) =>
  await new Promise((resolve) => asked.push({ record, request, answer: resolve }))
let controller: AnnotationController
const getController = () => controller

beforeEach(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  document.body.innerHTML = `<p>An <span id="a">inexorable</span> <span id="b">decline</span> in <span id="c">scope</span>.</p>`
  asked = []
  controller = new AnnotationController({ removeLabel: "Remove" })
})

afterEach(() => {
  controller.dispose()
  Reflect.deleteProperty(Range.prototype, "getClientRects")
  delete window.__READ_FROG_PAGE_TOOLS__
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("the meanings of marks a page has none for", () => {
  it("are asked for one after another, and not for a mark gone meanwhile", async () => {
    const { unmount } = renderHook(() => usePageMarks(getController, loadGloss))
    send("a", "b", "c")
    await settle()
    expect(asked.map(({ record }) => record.surface)).toEqual(["inexorable"])

    send("a", "c")
    asked[0]!.answer("不可阻挡的")
    await settle()
    expect(asked.map(({ record }) => record.surface)).toEqual(["inexorable", "scope"])
    expect(asked[1]!.request).toMatchObject({
      text: "scope",
      paragraphs: ["An inexorable decline in scope."],
      surface: "website",
    })
    unmount()
  })

  it("failing, say so in a toast and never in a dialog the reader didn't ask for", async () => {
    const toast = vi.spyOn(toastManager, "add").mockReturnValue("toast")
    const { unmount } = renderHook(() => usePageMarks(getController, loadGloss))
    send("a", "b")
    await settle()
    for (const at of [0, 1]) {
      asked[at]!.request.onFailed(new Error("rate limited"))
      asked[at]!.answer(null)
      await settle()
    }

    const [, options] = vi.mocked(promptForBuiltInAiRefusal).mock.calls[0]!
    expect(await options.mayOpenDialog?.("logIn")).toBe(false)
    // The same toast again, not a second one.
    expect(toast.mock.calls.map(([{ id, description }]) => [id, description])).toEqual([
      ["page-marks-failed", "rate limited"],
      ["page-marks-failed", "rate limited"],
    ])
    expect(controller.registry.all().map(({ gloss }) => gloss)).toEqual(["", ""])
    unmount()
  })
})

it("draws the page's marks again when the UI is mounted again: the page doesn't know they went", async () => {
  const first = renderHook(() => usePageMarks(getController, loadGloss))
  send("a")
  first.unmount()
  controller.dispose()
  controller = new AnnotationController({ removeLabel: "Supprimer" })

  const second = renderHook(() => usePageMarks(getController, loadGloss))
  expect(controller.registry.all().map(({ surface }) => surface)).toEqual(["inexorable"])
  second.unmount()
})
