// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { ConfigSyncPlan } from "../scheduler"
import { renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { sendMessage } from "@/utils/message"
import { useConfigSyncOnOpen } from "../use-config-sync"

vi.mock("@/utils/message", () => ({
  sendMessage: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => {}),
}))

afterEach(() => {
  vi.mocked(sendMessage).mockClear()
})

function renderOnOpen(initialPlan: ConfigSyncPlan | null | undefined) {
  const store = createStore()
  store.set(configAtom, {
    ...DEFAULT_CONFIG,
    betaExperience: { ...DEFAULT_CONFIG.betaExperience, cloudSync: true },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  )
  return renderHook(({ plan }) => useConfigSyncOnOpen(plan), {
    wrapper,
    initialProps: { plan: initialPlan },
  })
}

function sentPlans() {
  return vi
    .mocked(sendMessage)
    .mock.calls.filter(([type]) => type === "configSyncOpened")
    .map(([, data]) => (data as { plan?: ConfigSyncPlan | null }).plan)
}

describe("opening the popup or the options page", () => {
  it("syncs once the plan is known, and once more when it turns paid while the page is open", () => {
    const hook = renderOnOpen(undefined)
    expect(sentPlans()).toEqual([])

    hook.rerender({ plan: "free" })
    // Read again as the page comes back into view: still Free.
    hook.rerender({ plan: null })
    hook.rerender({ plan: "free" })
    expect(sentPlans()).toEqual(["free"])

    // The user paid in another tab and came back to the page.
    hook.rerender({ plan: "pro" })
    hook.rerender({ plan: "ultra" })
    hook.rerender({ plan: "free" })
    expect(sentPlans()).toEqual(["free", "pro"])
  })

  it("syncs once for a page that opens on a paid plan", () => {
    const hook = renderOnOpen("ultra")
    hook.rerender({ plan: "pro" })
    hook.rerender({ plan: "free" })
    expect(sentPlans()).toEqual(["ultra"])
  })
})
