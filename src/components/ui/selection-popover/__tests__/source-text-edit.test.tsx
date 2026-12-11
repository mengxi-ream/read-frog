// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { configAtom } from "@/utils/atoms/config"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"
import { EditableSelectionSource, useSourceTextEdit } from "../source-text-edit"

vi.mock("@/hooks/use-text-to-speech", () => ({
  useTextToSpeech: () => ({
    play: vi.fn<(...args: any[]) => any>(async () => {}),
    stop: vi.fn<(...args: any[]) => any>(),
    isFetching: false,
    isPlaying: false,
  }),
}))

afterEach(cleanup)

describe("useSourceTextEdit", () => {
  it("shows the run's text until a fix is confirmed", () => {
    const { result } = renderHook(() => useSourceTextEdit("桜。", "run-1"))
    expect(result.current.text).toBe("桜。")
    expect(result.current.next).toBeNull()

    act(() => result.current.setEditing(true))
    expect(result.current.editing).toBe(true)
    expect(result.current.typed).toBe("桜。")
    act(() => result.current.commit("  桜 \n"))

    expect(result.current.text).toBe("桜")
    expect(result.current.next).toBe("桜")
    expect(result.current.editing).toBe(false)
  })

  it("takes a fix that reads as the run's text for no fix", () => {
    const { result } = renderHook(() => useSourceTextEdit("桜", "run-1"))

    act(() => result.current.commit(" 桜 "))

    expect(result.current.next).toBeNull()
  })

  it("gives Regenerate what the open editor holds, over the confirmed fix", () => {
    const { result } = renderHook(() => useSourceTextEdit("runnin.", "run-1"))
    act(() => result.current.commit("runnin"))
    act(() => result.current.setEditing(true))
    // The editor reopens on the confirmed fix.
    expect(result.current.typed).toBe("runnin")

    act(() => result.current.setTyped(" running "))
    expect(result.current.next).toBe("running")
    // The text on show stays the confirmed one until ✓.
    expect(result.current.text).toBe("runnin")

    // Typed back to the run's text: nothing to run on in its place.
    act(() => result.current.setTyped("runnin."))
    expect(result.current.next).toBeNull()

    // An emptied editor is no text: the confirmed fix stands.
    act(() => result.current.setTyped("  "))
    expect(result.current.next).toBe("runnin")
  })

  it("drops the fix and closes the editor for another run", () => {
    const { result, rerender } = renderHook(({ text, runKey }) => useSourceTextEdit(text, runKey), {
      initialProps: { text: "桜。", runKey: "run-1" },
    })
    act(() => result.current.commit("桜"))
    act(() => result.current.setEditing(true))

    rerender({ text: "桜", runKey: "run-2" })

    expect(result.current.text).toBe("桜")
    expect(result.current.next).toBeNull()
    expect(result.current.editing).toBe(false)
  })
})

function Harness({ runText }: { runText: string }) {
  const edit = useSourceTextEdit(runText, "run")
  return (
    <>
      <EditableSelectionSource edit={edit} />
      <output data-testid="next">{edit.next ?? ""}</output>
    </>
  )
}

function renderSource(runText = "桜。") {
  const store = createStore()
  store.set(configAtom, DEFAULT_CONFIG)
  const keydown = vi.fn<(event: KeyboardEvent) => void>()
  document.addEventListener("keydown", keydown)
  const view = render(
    <Provider store={store}>
      <TooltipProvider>
        <Harness runText={runText} />
      </TooltipProvider>
    </Provider>,
  )
  return { ...view, keydown }
}

const editButton = () => screen.queryByRole("button", { name: i18n.t("sourceEdit.edit") })
const doneButton = () => screen.getByRole("button", { name: i18n.t("sourceEdit.done") })
const cancelButton = () => screen.getByRole("button", { name: i18n.t("sourceEdit.cancel") })
const textbox = () => screen.getByRole<HTMLTextAreaElement>("textbox")
const shownText = () => document.querySelector("p")?.textContent

describe("EditableSelectionSource", () => {
  it("puts a pencil after the copy and speak buttons", () => {
    renderSource()

    const buttons = screen.getAllByRole("button")
    const pencil = editButton()!
    const speak = buttons.find((button) => button.querySelector(".tabler-icon-volume"))!
    expect(speak.compareDocumentPosition(pencil) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("edits the text in place, focused at its end, with cancel and confirm in place of the buttons", () => {
    renderSource()

    fireEvent.click(editButton()!)

    expect(textbox().value).toBe("桜。")
    expect(document.activeElement).toBe(textbox())
    expect(textbox().selectionStart).toBe(2)
    expect(editButton()).toBeNull()
    expect(doneButton()).toBeInTheDocument()
    expect(cancelButton()).toBeInTheDocument()
  })

  it("shows the fix once confirmed with ✓", () => {
    renderSource()
    fireEvent.click(editButton()!)
    fireEvent.change(textbox(), { target: { value: "桜" } })

    fireEvent.click(doneButton())

    expect(screen.queryByRole("textbox")).toBeNull()
    expect(shownText()).toBe("桜")
    expect(screen.getByTestId("next").textContent).toBe("桜")
  })

  it("confirms on Enter, and starts a new line on Shift+Enter", () => {
    renderSource()
    fireEvent.click(editButton()!)
    fireEvent.change(textbox(), { target: { value: "桜" } })

    expect(fireEvent.keyDown(textbox(), { key: "Enter", shiftKey: true })).toBe(true)
    expect(screen.getByRole("textbox")).toBeInTheDocument()

    fireEvent.keyDown(textbox(), { key: "Enter" })
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(shownText()).toBe("桜")
  })

  it("ignores the Enter that confirms an input method's candidate", () => {
    renderSource()
    fireEvent.click(editButton()!)

    fireEvent.keyDown(textbox(), { key: "Enter", isComposing: true })
    fireEvent.keyDown(textbox(), { key: "Enter", keyCode: 229 })

    expect(screen.getByRole("textbox")).toBeInTheDocument()
  })

  it("leaves the text as it was on ✗ or Escape", () => {
    renderSource()
    fireEvent.click(editButton()!)
    fireEvent.change(textbox(), { target: { value: "梅" } })
    fireEvent.click(cancelButton())
    expect(shownText()).toBe("桜。")

    fireEvent.click(editButton()!)
    expect(textbox().value).toBe("桜。")
    fireEvent.change(textbox(), { target: { value: "梅" } })
    fireEvent.keyDown(textbox(), { key: "Escape" })

    expect(screen.queryByRole("textbox")).toBeNull()
    expect(shownText()).toBe("桜。")
    expect(screen.getByTestId("next").textContent).toBe("")
  })

  it("cannot confirm an empty text", () => {
    renderSource()
    fireEvent.click(editButton()!)
    fireEvent.change(textbox(), { target: { value: "  " } })

    expect(doneButton()).toBeDisabled()
    fireEvent.keyDown(textbox(), { key: "Enter" })
    expect(screen.getByRole("textbox")).toBeInTheDocument()
  })

  it("keeps typed keys from the page", () => {
    const { keydown } = renderSource()
    fireEvent.click(editButton()!)

    fireEvent.keyDown(textbox(), { key: "f" })
    fireEvent.keyDown(textbox(), { key: "Escape" })

    expect(keydown).not.toHaveBeenCalled()
    document.removeEventListener("keydown", keydown)
  })
})
