// @vitest-environment jsdom

import type { ReactNode } from "react"
import type { ChatActionSubject } from "@/utils/chat/types"
import { act, renderHook } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { useChatForAction } from "../use-chat-for-action"

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<unknown>>(),
  hasBrowserSidePanel: true,
}))
vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("@/utils/side-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/side-panel")>()),
  hasBrowserSidePanel: () => mocks.hasBrowserSidePanel,
}))

const subject: ChatActionSubject = {
  kind: "change",
  actionId: "explain",
  name: "Explain",
  icon: "tabler:star",
}

/** The page's buttons that use the hook, side by side. */
function renderButtons(sidePanelEnabled = true) {
  const store = createStore()
  store.set(configAtom, {
    ...DEFAULT_CONFIG,
    sidePanel: { ...DEFAULT_CONFIG.sidePanel, enabled: sidePanelEnabled },
  })
  const { result } = renderHook(() => [useChatForAction(), useChatForAction()] as const, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  })
  return result
}

beforeEach(() => {
  mocks.sendMessage.mockReset().mockResolvedValue({ ok: true, shown: true })
  mocks.hasBrowserSidePanel = true
})

describe("useChatForAction", () => {
  it("asks for Chat in the click itself, before anything is awaited", async () => {
    const buttons = renderButtons()
    await act(async () => {
      const opened = buttons.current[0]!(subject)
      expect(mocks.sendMessage).toHaveBeenCalledWith("openChatForAction", { subject })
      await expect(opened).resolves.toBe(true)
    })
    expect(buttons.current[0]).not.toBeNull()
  })

  it("offers nothing in a browser without a panel of its own, or with the panel turned off", () => {
    expect(renderButtons(false).current).toEqual([null, null])
    mocks.hasBrowserSidePanel = false
    expect(renderButtons().current).toEqual([null, null])
  })

  it.each([
    ["did not open", async () => ({ ok: true, shown: false })],
    ["has no tab to open in", async () => ({ ok: false })],
    ["could not be asked for", async () => await Promise.reject(new Error("no background"))],
  ])("has the whole page do without Chat once it %s", async (_name, reply) => {
    mocks.sendMessage.mockImplementation(reply)
    const buttons = renderButtons()
    await act(async () => {
      await expect(buttons.current[0]!(subject)).resolves.toBe(false)
    })
    expect(buttons.current).toEqual([null, null])
  })
})
