// @vitest-environment jsdom
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { AiConfigHelperButton, CopyPromptButton } from "../ai-config-helper-button"

const HELPER = "options.selectionToolbar.customActions.form.aiConfigHelper"

const mocks = vi.hoisted(() => ({
  list: vi.fn<() => Promise<Array<{ id: string; name: string }>>>(),
  getSchema: vi.fn<(input: { id: string }) => Promise<{ notebaseColumns: unknown[] }>>(),
  /** Who the page takes as signed in, and who the account itself says is: null signed out. */
  signedIn: { page: null as string | null, account: null as string | null },
  /** Settles when the account answers who is signed in; at once when null. */
  sessionAnswers: null as Promise<void> | null,
}))
vi.mock("@/utils/orpc/client", () => ({
  orpcClient: { notebase: { list: mocks.list, getSchema: mocks.getSchema } },
}))
vi.mock("@/utils/auth/auth-client", () => {
  const session = (id: string | null) => (id === null ? null : { user: { id } })
  return {
    authClient: {
      useSession: () => ({ data: session(mocks.signedIn.page), isPending: false }),
      // As the server: it answers for whoever was signed in as it was asked.
      getSession: async () => {
        const account = mocks.signedIn.account
        await mocks.sessionAnswers
        return { data: session(account), error: null }
      },
    },
  }
})

function signIn(id: string | null) {
  mocks.signedIn.page = id
  mocks.signedIn.account = id
}

const ACTION: SelectionToolbarCustomAction = {
  id: "words",
  name: "Words",
  icon: "tabler:book",
  providerId: "provider",
  systemPrompt: "",
  prompt: "",
  outputSchema: [{ id: "field-word", name: "Word", type: "string", description: "" }],
}

describe("the AI config helper's copy button", () => {
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {})

  const NO_NOTEBASES = "You don't have the ids of my Notebases"
  const copiedLast = () => writeText.mock.calls.at(-1)![0]

  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    mocks.getSchema.mockResolvedValue({ notebaseColumns: [] })
    signIn("reader")
  })

  afterEach(() => {
    cleanup()
    // A test that failed half way leaves its clock and its spies behind.
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    // Also the answers a test queued and did not take: the next test's are its own.
    mocks.list.mockReset()
    mocks.getSchema.mockReset()
    mocks.sessionAnswers = null
  })

  /** What was asked for so far is in, or could not be read. */
  const settle = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }

  /** The four seconds a read is waited for, cut to none. */
  function withoutTheWait() {
    const wait = globalThis.setTimeout
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      handler: () => void,
      delay?: number,
      ...rest: unknown[]
    ) => wait(handler, delay === 4000 ? 0 : delay, ...rest)) as typeof setTimeout)
  }

  // A browser lets a page write to the clipboard only shortly after a press:
  // the Notebases are read as the popover opens, so the press need not wait.
  it("reads the Notebases as the popover opens, and copies on the press without asking again", async () => {
    let arrive!: (notebases: Array<{ id: string; name: string }>) => void
    mocks.list.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    const store = createStore()
    store.set(configAtom, structuredClone(DEFAULT_CONFIG))
    render(
      <Provider store={store}>
        <AiConfigHelperButton getAction={() => ACTION} />
      </Provider>,
    )
    expect(mocks.list).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: `${HELPER}.trigger` }))
    // Named "Loading ... Copy" while the Notebases are on their way.
    const copy = await screen.findByRole("button", { name: new RegExp(`${HELPER}.copy$`) })
    expect(mocks.list).toHaveBeenCalledTimes(1)
    expect(copy).toBeDisabled()

    arrive([{ id: "nb-1", name: "Vocabulary" }])
    await waitFor(() => expect(copy).toBeEnabled())
    fireEvent.click(copy)

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0]![0]).toContain("Vocabulary")
    expect(mocks.list).toHaveBeenCalledTimes(1)
  })

  // The button at the editor's foot has no popover to open first.
  describe("at the editor's foot", () => {
    const COPY = "options.selectionToolbar.customActions.form.chat.copyPrompt"

    function renderFoot() {
      const store = createStore()
      store.set(configAtom, structuredClone(DEFAULT_CONFIG))
      const ui = () => (
        <Provider store={store}>
          <CopyPromptButton getAction={() => ACTION} />
        </Provider>
      )
      const { rerender } = render(ui())
      const button = screen.getByRole("button", { name: COPY })
      /** Presses it and gives what it copied. */
      const press = async () => {
        const before = writeText.mock.calls.length
        fireEvent.click(button)
        await waitFor(() => expect(writeText).toHaveBeenCalledTimes(before + 1))
        return copiedLast()
      }
      /** The Notebases asked for so far are in, or could not be read. */
      const settled = async () => {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
      }
      return { button, press, settled, redraw: () => rerender(ui()) }
    }

    const renderFootButton = () => renderFoot().button

    it("reads the Notebases as the pointer reaches it, once, and copies them on the press", async () => {
      mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
      const button = renderFootButton()
      expect(mocks.list).not.toHaveBeenCalled()

      fireEvent.pointerEnter(button)
      // The pointer crossing it again, and the focus the press brings, ask nothing more.
      fireEvent.pointerEnter(button)
      fireEvent.focus(button)
      await waitFor(() => expect(mocks.getSchema).toHaveBeenCalledTimes(1))
      await Promise.resolve()
      fireEvent.click(button)

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
      expect(writeText.mock.calls[0]![0]).toContain("Vocabulary")
      expect(mocks.list).toHaveBeenCalledTimes(1)
    })

    // A tap's focus and click come within a millisecond or two of each other,
    // long after the finger came down. That focus is the press's own, not the
    // keyboard's: here an event with no focus behind it, as `:focus-visible` sees it.
    it("copies them at a tap, whose focus and click come together", async () => {
      mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
      const { button, settled } = renderFoot()

      fireEvent.pointerEnter(button)
      await settled()
      fireEvent.focus(button)
      fireEvent.click(button)

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
      expect(copiedLast()).toContain("Vocabulary")
    })

    it("reads them as the keyboard's focus reaches it, with no pointer", async () => {
      mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
      const { button, press, settled } = renderFoot()

      act(() => button.focus())
      await settled()

      expect(mocks.list).toHaveBeenCalledTimes(1)
      expect(await press()).toContain("Vocabulary")
    })

    // The page stays open while one account signs out and another signs in:
    // what was read for the first is its own, and never the second's prompt.
    it("copies none of the Notebases of the account that signed out, and reads the next one's", async () => {
      mocks.list.mockResolvedValueOnce([{ id: "nb-1", name: "Vocabulary" }])
      const { button, press, settled, redraw } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain("Vocabulary")

      let arrive!: (notebases: Array<{ id: string; name: string }>) => void
      mocks.list.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
      signIn("another")
      redraw()
      // Pressed before the new account's are in: none, rather than the last one's.
      fireEvent.pointerEnter(button)
      const early = await press()
      expect(early).not.toContain("Vocabulary")
      expect(early).not.toContain("nb-1")
      expect(early).toContain(NO_NOTEBASES)

      arrive([{ id: "nb-2", name: "Travel words" }])
      await settled()
      const late = await press()
      expect(late).toContain("Travel words")
      expect(late).not.toContain("Vocabulary")
      expect(mocks.list).toHaveBeenCalledTimes(2)
    })

    it("is not kept from reading by the pointer never leaving: the press itself reads the next account's", async () => {
      mocks.list
        .mockResolvedValueOnce([{ id: "nb-1", name: "Vocabulary" }])
        .mockResolvedValueOnce([{ id: "nb-2", name: "Travel words" }])
      const { button, press, settled, redraw } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()

      signIn("another")
      redraw()
      expect(await press()).toContain(NO_NOTEBASES)
      await settled()
      const late = await press()
      expect(late).toContain("Travel words")
      expect(late).not.toContain("Vocabulary")
    })

    // Signed in again in another tab, the page hears of it only when it is
    // shown again. Who is signed in is asked of the account as the pointer comes.
    it("takes the account's word for who is signed in where the page has not heard yet", async () => {
      mocks.list
        .mockResolvedValueOnce([{ id: "nb-1", name: "Vocabulary" }])
        .mockResolvedValueOnce([{ id: "nb-2", name: "Travel words" }])
      const { button, press, settled } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()

      mocks.signedIn.account = "another"
      fireEvent.pointerEnter(button)
      await settled()

      const copied = await press()
      expect(copied).not.toContain("Vocabulary")
      expect(copied).not.toContain("Travel words")
      expect(copied).toContain(NO_NOTEBASES)
    })

    // The page has not heard, and the press comes before the account answers
    // who is signed in: what is at hand may be another's, so none is copied.
    it("copies none while it is still asking who is signed in", async () => {
      // As the server answers: each account its own.
      mocks.list.mockImplementation(async () =>
        mocks.signedIn.account === "reader"
          ? [{ id: "nb-1", name: "Vocabulary" }]
          : [{ id: "nb-2", name: "Travel words" }],
      )
      const { button, press, settled } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain("Vocabulary")

      mocks.signedIn.account = "another"
      act(() => button.focus())
      const early = await press()
      expect(early).not.toContain("Vocabulary")
      expect(early).toContain(NO_NOTEBASES)

      // The same account, asked again: its own are at hand once it has answered.
      mocks.signedIn.account = "reader"
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain("Vocabulary")
    })

    // A screen reader's press, or one by voice: no pointer comes first, and the
    // focus it brings is not the keyboard's. The press itself asks, for the next.
    it("reads them at a press that nothing came before, and copies them at the next", async () => {
      mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
      const { button, press, settled } = renderFoot()

      fireEvent.focus(button)
      expect(await press()).toContain(NO_NOTEBASES)
      await settled()

      fireEvent.focus(button)
      expect(await press()).toContain("Vocabulary")
      expect(mocks.list).toHaveBeenCalledTimes(1)
    })

    // Such a press has only the page's word for who is signed in, and the page
    // hears of another account late. So every press asks the account: the one
    // press may still carry what the page believes, the next does not.
    it("asks who is signed in at every press, so only one carries what the page wrongly believes", async () => {
      mocks.list.mockImplementation(async () => [
        { id: `nb-${mocks.signedIn.account}`, name: `Words of ${mocks.signedIn.account}` },
      ])
      const { button, press, settled } = renderFoot()
      fireEvent.focus(button)
      await press()
      await settled()
      fireEvent.focus(button)
      expect(await press()).toContain("Words of reader")

      // Another account signs in, in another window: the page still says "reader".
      mocks.signedIn.account = "another"
      fireEvent.focus(button)
      expect(await press()).toContain("Words of reader")
      await settled()

      fireEvent.focus(button)
      const next = await press()
      expect(next).not.toContain("Words of reader")
      expect(next).toContain(NO_NOTEBASES)
    })

    // Such a reader has no pointer or keyboard to ask ahead of the press. What
    // one press read is not all they ever get: a press that comes after the
    // time they are taken as read asks for them again, for the press after it.
    it("reads them again at a press long after the last read, for a Notebase made since", async () => {
      // As the server: what the account has as it is asked.
      const made = [{ id: "nb-1", name: "Vocabulary" }]
      mocks.list.mockImplementation(async () => [...made])
      const { button, press, settled } = renderFoot()
      const clock = vi.spyOn(performance, "now")
      const start = performance.now()
      clock.mockReturnValue(start)
      fireEvent.focus(button)
      await press()
      await settled()

      made.push({ id: "nb-2", name: "Travel words" })
      clock.mockReturnValue(start + 31_000)
      const early = await press()
      expect(early).toContain("Vocabulary")
      expect(early).not.toContain("Travel words")
      await settled()

      expect(await press()).toContain("Travel words")
      expect(mocks.list).toHaveBeenCalledTimes(2)
    })

    // The second press of a double click comes before the account has answered
    // the first one's ask. That ask is for the presses to come: it takes none
    // of the Notebases at hand from this one.
    it("copies them at both presses of a double click, the account yet to answer the first", async () => {
      mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
      const { button, press, settled } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()

      let answer!: () => void
      mocks.sessionAnswers = new Promise((resolve) => (answer = resolve))
      expect(await press()).toContain("Vocabulary")
      expect(await press()).toContain("Vocabulary")

      answer()
      await settled()
      expect(mocks.list).toHaveBeenCalledTimes(1)
    })

    // An answer may come after one that was asked for later. What the later one
    // dropped stays dropped: nothing read for the account before is used again.
    it("does not bring back what a later answer dropped when an earlier one comes in", async () => {
      // As the server: each account its own, and nothing for nobody.
      mocks.list.mockImplementation(async () => {
        if (mocks.signedIn.account === null) throw new Error("UNAUTHORIZED")
        return [{ id: "nb-1", name: `Words of ${mocks.signedIn.account}` }]
      })
      const { button, press, settled } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain("Words of reader")

      // The pointer's ask is still on its way when the account signs out.
      let answer!: () => void
      mocks.sessionAnswers = new Promise((resolve) => (answer = resolve))
      fireEvent.pointerEnter(button)
      mocks.signedIn.account = null
      mocks.sessionAnswers = null
      // A press asks too, and hears first: signed out.
      fireEvent.focus(button)
      expect(await press()).toContain(NO_NOTEBASES)
      await settled()

      // The earlier ask's answer, "reader", comes in last.
      answer()
      await settled()
      fireEvent.focus(button)
      const copied = await press()
      expect(copied).not.toContain("Words of reader")
      expect(copied).toContain(NO_NOTEBASES)
    })

    // Read in more than the four seconds they are waited for, they are late,
    // not lost: the next ask takes them, once the account has said they are its own.
    it("copies the ones that came after the wait for them was over, at the next ask", async () => {
      withoutTheWait()
      let arrive!: (notebases: Array<{ id: string; name: string }>) => void
      mocks.list.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
      const { button, press, settled } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain(NO_NOTEBASES)

      arrive([{ id: "nb-1", name: "Vocabulary" }])
      await settled()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain("Vocabulary")
      expect(mocks.list).toHaveBeenCalledTimes(1)
    })

    it("leaves the ones that came late to the account they were read for", async () => {
      withoutTheWait()
      let arrive!: (notebases: Array<{ id: string; name: string }>) => void
      mocks.list
        .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
        .mockResolvedValueOnce([{ id: "nb-2", name: "Travel words" }])
      const { button, press, settled, redraw } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()

      // Another account signs in while the first one's are still on their way.
      signIn("another")
      redraw()
      arrive([{ id: "nb-1", name: "Vocabulary" }])
      await settled()
      const early = await press()
      expect(early).not.toContain("Vocabulary")
      expect(early).toContain(NO_NOTEBASES)
      await settled()

      const late = await press()
      expect(late).toContain("Travel words")
      expect(late).not.toContain("Vocabulary")
      expect(mocks.list).toHaveBeenCalledTimes(2)
    })

    it("reads again after ones that failed once the wait for them was over", async () => {
      withoutTheWait()
      let fail!: (error: Error) => void
      mocks.list
        .mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
        .mockResolvedValueOnce([{ id: "nb-1", name: "Vocabulary" }])
      const { button, press, settled } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()

      fail(new Error("offline"))
      await settled()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain("Vocabulary")
      expect(mocks.list).toHaveBeenCalledTimes(2)
    })

    it("reads them at once after a sign-in, though it asked a moment ago signed out", async () => {
      // As the server answers: nothing for nobody.
      mocks.list.mockImplementation(async () => {
        if (mocks.signedIn.account === null) throw new Error("UNAUTHORIZED")
        return [{ id: "nb-1", name: "Vocabulary" }]
      })
      signIn(null)
      const { button, press, settled, redraw } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain(NO_NOTEBASES)

      signIn("reader")
      redraw()
      fireEvent.pointerEnter(button)
      await settled()

      expect(await press()).toContain("Vocabulary")
    })

    it("reads them again at once after a read that failed", async () => {
      mocks.list.mockRejectedValueOnce(new Error("offline"))
      const { button, press, settled } = renderFoot()
      fireEvent.pointerEnter(button)
      await settled()
      expect(await press()).toContain(NO_NOTEBASES)

      mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
      fireEvent.pointerEnter(button)
      await settled()

      expect(await press()).toContain("Vocabulary")
      // The press that found none asked too.
      expect(mocks.list).toHaveBeenCalledTimes(3)
    })

    it("never waits for them: pressed before they are in, it copies the prompt without", async () => {
      mocks.list.mockReturnValue(new Promise(() => {}))
      const button = renderFootButton()

      act(() => button.focus())
      fireEvent.click(button)

      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
      expect(writeText.mock.calls[0]![0]).toContain("You don't have the ids of my Notebases")
      expect(button).toBeEnabled()
    })
  })

  function renderButton() {
    const store = createStore()
    store.set(configAtom, structuredClone(DEFAULT_CONFIG))
    const ui = () => (
      <Provider store={store}>
        <AiConfigHelperButton getAction={() => ACTION} />
      </Provider>
    )
    const { rerender } = render(ui())
    const trigger = () => screen.getByRole("button", { name: `${HELPER}.trigger` })
    const copy = () => screen.findByRole("button", { name: new RegExp(`${HELPER}.copy$`) })
    return { trigger, copy, redraw: () => rerender(ui()) }
  }

  // The popover reads as it opens, and may stay open while the account changes.
  it("copies none of the last account's Notebases from a popover left open, and reads the next one's", async () => {
    mocks.list
      .mockResolvedValueOnce([{ id: "nb-1", name: "Vocabulary" }])
      .mockResolvedValueOnce([{ id: "nb-2", name: "Travel words" }])
    const { trigger, copy, redraw } = renderButton()
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())

    signIn("another")
    redraw()
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(copiedLast()).not.toContain("Vocabulary")
    expect(copiedLast()).toContain(NO_NOTEBASES)

    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(copiedLast()).toContain("Travel words")
    expect(copiedLast()).not.toContain("Vocabulary")
  })

  // Two windows side by side: the account changes in one, and this page is
  // never hidden, so its own session has not heard when the press comes.
  it("asks who is signed in as the pointer reaches Copy in a popover left open", async () => {
    mocks.list.mockImplementation(async () =>
      mocks.signedIn.account === "reader"
        ? [{ id: "nb-1", name: "Vocabulary" }]
        : [{ id: "nb-2", name: "Travel words" }],
    )
    const { trigger, copy } = renderButton()
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())

    mocks.signedIn.account = "another"
    fireEvent.pointerEnter(button)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(copiedLast()).not.toContain("Vocabulary")
    expect(copiedLast()).toContain(NO_NOTEBASES)
  })

  // Asked for by the pointer or the focus, they are read behind a button that
  // stays as it is. Taken away while they are read, it could never be pressed
  // once a read failed: a browser tells a button that can be pressed again of
  // the pointer resting on it, which asks again.
  it("stays pressable when the pointer reaches Copy after a read that failed", async () => {
    let fail!: (error: Error) => void
    mocks.list
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
    const { trigger, copy } = renderButton()
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())

    fireEvent.pointerEnter(button)
    await settle()
    expect(mocks.list).toHaveBeenCalledTimes(2)
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(copiedLast()).toContain(NO_NOTEBASES)

    fail(new Error("offline"))
    await settle()
    expect(button).toBeEnabled()
  })

  it("stays pressable, with the ones at hand, when the pointer reaches Copy long after it opened", async () => {
    let arrive!: (notebases: Array<{ id: string; name: string }>) => void
    mocks.list
      .mockResolvedValueOnce([{ id: "nb-1", name: "Vocabulary" }])
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
    const { trigger, copy } = renderButton()
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())

    const opened = performance.now()
    vi.spyOn(performance, "now").mockReturnValue(opened + 31_000)
    act(() => button.focus())
    fireEvent.pointerEnter(button)
    await settle()
    expect(mocks.list).toHaveBeenCalledTimes(2)
    // Still there to press, and the keyboard's focus is still on it.
    expect(button).toBeEnabled()
    expect(button).toHaveFocus()
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(copiedLast()).toContain("Vocabulary")

    arrive([{ id: "nb-9", name: "Newer words" }])
    await settle()
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(copiedLast()).toContain("Newer words")
    vi.restoreAllMocks()
  })

  it("is pressable again when the account answers only after the wait for it is over", async () => {
    withoutTheWait()
    let answer!: () => void
    mocks.sessionAnswers = new Promise((resolve) => (answer = resolve))
    mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
    const { trigger, copy } = renderButton()
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())

    answer()
    mocks.sessionAnswers = null
    await settle()
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))

    // What the late answer set off reading is there for the next ask.
    fireEvent.pointerEnter(button)
    await settle()
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(copiedLast()).toContain("Vocabulary")
    expect(mocks.list).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })

  it("waits four seconds for them from when it opens, however often the pointer comes meanwhile", async () => {
    vi.useFakeTimers()
    try {
      mocks.list.mockReturnValue(new Promise(() => {}))
      const { trigger } = renderButton()
      fireEvent.click(trigger())
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
      const button = screen.getByRole("button", { name: new RegExp(`${HELPER}.copy$`) })
      expect(button).toBeDisabled()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2900)
      })
      fireEvent.pointerEnter(button)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(900)
      })
      expect(button).toBeDisabled()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200)
      })
      expect(button).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("copies them at a tap on Copy, whose focus and click come together", async () => {
    mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
    const { trigger, copy } = renderButton()
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())

    fireEvent.pointerEnter(button)
    await settle()
    fireEvent.focus(button)
    fireEvent.click(button)

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(copiedLast()).toContain("Vocabulary")
  })

  it("reads nothing more for a pointer that reaches Copy a moment after the popover opened", async () => {
    mocks.list.mockResolvedValue([{ id: "nb-1", name: "Vocabulary" }])
    const { trigger, copy } = renderButton()
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())

    fireEvent.pointerEnter(button)
    fireEvent.focus(button)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(button).toBeEnabled()
    fireEvent.click(button)

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(copiedLast()).toContain("Vocabulary")
    expect(mocks.list).toHaveBeenCalledTimes(1)
  })

  it("waits for the read of the latest opening, though an earlier one's comes in meanwhile", async () => {
    let arriveFirst!: (notebases: Array<{ id: string; name: string }>) => void
    let arriveSecond!: (notebases: Array<{ id: string; name: string }>) => void
    mocks.list
      .mockReturnValueOnce(new Promise((resolve) => (arriveFirst = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (arriveSecond = resolve)))
    const { trigger, copy } = renderButton()

    fireEvent.click(trigger())
    expect(await copy()).toBeDisabled()
    fireEvent.click(trigger())
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2))

    arriveFirst([{ id: "nb-1", name: "Vocabulary" }])
    await settle()
    expect(button).toBeDisabled()

    arriveSecond([{ id: "nb-2", name: "Travel words" }])
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(copiedLast()).toContain("Travel words")
    expect(copiedLast()).not.toContain("Vocabulary")
  })

  it("takes the answer of the latest opening, not one that comes late from an earlier", async () => {
    let arriveLate!: (notebases: Array<{ id: string; name: string }>) => void
    mocks.list
      .mockReturnValueOnce(new Promise((resolve) => (arriveLate = resolve)))
      .mockResolvedValueOnce([{ id: "nb-2", name: "Travel words" }])
    const { trigger, copy } = renderButton()

    fireEvent.click(trigger())
    await copy()
    fireEvent.click(trigger())
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())
    arriveLate([{ id: "nb-1", name: "Vocabulary" }])
    await new Promise((resolve) => setTimeout(resolve, 0))

    fireEvent.click(button)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0]![0]).toContain("Travel words")
    expect(writeText.mock.calls[0]![0]).not.toContain("Vocabulary")
  })

  it("lets the prompt be copied without the Notebases when reading them hangs", async () => {
    // The wait for them, cut short: four seconds in the page.
    const wait = globalThis.setTimeout
    const waits: number[] = []
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      handler: () => void,
      delay?: number,
      ...rest: unknown[]
    ) => {
      if (delay === 4000) waits.push(delay)
      return wait(handler, delay === 4000 ? 0 : delay, ...rest)
    }) as typeof setTimeout)
    mocks.list.mockReturnValue(new Promise(() => {}))
    const { trigger, copy } = renderButton()

    fireEvent.click(trigger())
    const button = await copy()
    await waitFor(() => expect(button).toBeEnabled())
    expect(waits).toEqual([4000])
    fireEvent.click(button)

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0]![0]).toContain("You don't have the ids of my Notebases")
    vi.restoreAllMocks()
  })
})
