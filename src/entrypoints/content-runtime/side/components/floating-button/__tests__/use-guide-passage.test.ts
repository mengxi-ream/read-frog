// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { URL_CHANGE_EVENT } from "@/entrypoints/content-runtime/host/listen"
import { useGuidePassage } from "../use-guide-passage"

const env = vi.hoisted(() => ({ WXT_OFFICIAL_SITE_ORIGINS: [] as string[] }))
vi.mock("@/env", () => ({ env }))

const PASSAGE = "<p data-read-frog-guide-passage>Les trains de nuit sont de retour.</p>"

/** What the website's router does: the address, then the next step's content. */
async function goTo(path: string, html: string) {
  await act(async () => {
    window.history.pushState(null, "", path)
    window.dispatchEvent(new Event(URL_CHANGE_EVENT))
    document.body.innerHTML = html
  })
}

describe("useGuidePassage", () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    document.body.replaceChildren()
    window.history.replaceState(null, "", "/")
  })

  it("follows the guide from choosing a language to the passage and past it", async () => {
    env.WXT_OFFICIAL_SITE_ORIGINS = [window.location.origin]
    window.history.replaceState(null, "", "/zh/guide/step-2")
    const { result } = renderHook(() => useGuidePassage(true))
    expect(result.current).toBe(false)

    await goTo("/zh/guide/step-3", PASSAGE)
    await waitFor(() => expect(result.current).toBe(true))

    await act(async () => document.querySelector("p")!.remove())
    await waitFor(() => expect(result.current).toBe(false))
  })

  it("starts watching when the website moves on to its guide", async () => {
    env.WXT_OFFICIAL_SITE_ORIGINS = [window.location.origin]
    document.body.innerHTML = PASSAGE
    const { result } = renderHook(() => useGuidePassage(true))
    expect(result.current).toBe(false)

    await goTo("/guide/step-3", "")
    await act(async () => void (document.body.innerHTML = PASSAGE))
    await waitFor(() => expect(result.current).toBe(true))
  })

  it.each([
    ["on another website", true, "https://www.readfrog.app"],
    ["on a computer", false, window.location.origin],
  ])("listens to nothing %s", (_, enabled, origin) => {
    env.WXT_OFFICIAL_SITE_ORIGINS = [origin]
    window.history.replaceState(null, "", "/guide/step-3")
    document.body.innerHTML = PASSAGE
    const observe = vi.spyOn(MutationObserver.prototype, "observe")
    const listen = vi.spyOn(window, "addEventListener")
    const { result } = renderHook(() => useGuidePassage(enabled))
    expect(result.current).toBe(false)
    expect(observe).not.toHaveBeenCalled()
    expect(listen).not.toHaveBeenCalledWith(URL_CHANGE_EVENT, expect.anything())
  })
})
