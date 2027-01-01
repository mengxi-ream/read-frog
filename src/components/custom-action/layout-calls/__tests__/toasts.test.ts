import { ORPCError } from "@orpc/client"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createLayoutCallNotices } from "../toasts"

const mocks = vi.hoisted(() => ({
  add: vi.fn<(toast: Record<string, any>) => string>(() => "toast-1"),
  close: vi.fn<(id: string) => void>(),
  sendMessage: vi.fn<(type: string, data: unknown) => Promise<void>>(async () => {}),
  failed: vi.fn<(...args: unknown[]) => void>(),
  partly: vi.fn<(...args: unknown[]) => void>(),
  limit: vi.fn<() => void>(),
}))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: mocks.add, close: mocks.close },
}))
vi.mock("@/utils/message", () => ({ sendMessage: mocks.sendMessage }))
vi.mock("../../connected-app-toasts", () => ({
  showConnectedAppFailedToast: mocks.failed,
  showPartlySavedToast: mocks.partly,
}))
vi.mock("../../notebase-toasts", () => ({ showNotebaseLimitExceededToast: mocks.limit }))

beforeEach(() => {
  vi.clearAllMocks()
})

describe("createLayoutCallNotices", () => {
  it("sends a signed-out reader to the log-in page", () => {
    createLayoutCallNotices("my action").signInToSave()

    const toast = mocks.add.mock.calls[0]![0]
    expect(toast).toMatchObject({
      type: "error",
      title: "layoutCalls.signIn.title",
      description: "layoutCalls.signIn.description",
    })
    toast.actionProps.onClick()
    expect(mocks.close).toHaveBeenCalledExactlyOnceWith("toast-1")
    expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith("openPage", {
      url: "https://www.readfrog.app/log-in",
      active: true,
    })
  })

  it("opens the action's layout, where the Notebase can be picked again", () => {
    createLayoutCallNotices("my action").notebaseMissing()

    const toast = mocks.add.mock.calls[0]![0]
    expect(toast).toMatchObject({ title: "layoutCalls.notebaseMissing.title" })
    toast.actionProps.onClick()
    expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith("openOptionsPage", {
      route: "/custom-actions?actionId=my%20action&tab=config&section=custom-actions-layout",
    })
  })

  it("says how many notes the Notebase did not take, and why when it said", () => {
    const notices = createLayoutCallNotices("a")
    notices.notebaseFailed(2, new Error("Failed to fetch"))
    notices.notebaseFailed(1, "offline")
    // The server names the column by its id: not shown.
    notices.notebaseFailed(
      1,
      new ORPCError("CELL_VALIDATION_FAILED", {
        status: 422,
        message: 'Cell "3d2c1b0a" expected type "number", got "string"',
      }),
    )

    expect(mocks.add.mock.calls.map(([toast]) => toast)).toEqual([
      { type: "error", title: "layoutCalls.notSavedToNotebase", description: "Failed to fetch" },
      { type: "error", title: "layoutCalls.notSavedToNotebase", description: undefined },
      {
        type: "error",
        title: "layoutCalls.notSavedToNotebase",
        description: "layoutCalls.invalidContent",
      },
    ])
  })

  it("leaves an app's failure to its own toasts, with a way to its settings only", () => {
    const notices = createLayoutCallNotices("a")
    const error = { kind: "unavailable", reason: "not_running" } as const
    notices.appFailed("anki", error)
    // The words Maimemo's dictionary lacks: its toast names them.
    notices.appPartlySaved("maimemo", 2, error, ["qwzx", "zzyx"])
    notices.noteLimitReached()

    expect(mocks.failed).toHaveBeenCalledExactlyOnceWith("anki", error, {
      openSettings: expect.any(Function),
    })
    expect(mocks.partly).toHaveBeenCalledExactlyOnceWith(
      "maimemo",
      2,
      error,
      { openSettings: expect.any(Function) },
      ["qwzx", "zzyx"],
    )
    expect(mocks.limit).toHaveBeenCalledTimes(1)
  })
})
