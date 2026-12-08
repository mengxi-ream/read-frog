// @vitest-environment jsdom

import type { ReactElement, ReactNode } from "react"
import type { TranslatePromptObj } from "@/types/config/translate"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ConfigurePrompt } from "../configure-prompt"

const { configAtom, setConfigMock, testState } = vi.hoisted(() => ({
  configAtom: {},
  setConfigMock: vi.fn<(value: unknown) => void>(),
  testState: {
    config: { promptId: "default", patterns: [] as TranslatePromptObj[] },
  },
}))

vi.mock("jotai", () => ({
  useAtom: () => [testState.config, setConfigMock],
  useAtomValue: () => false,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: {
    t: (key: string) =>
      ({
        "options.translation.personalizedPrompts.editPrompt.name": "Name",
        "options.translation.personalizedPrompts.editPrompt.save": "Save changes",
      })[key] ?? key,
  },
}))

vi.mock("@/components/prompt-configurator/context", () => ({
  usePromptAtoms: () => ({ config: configAtom, exportMode: {} }),
  usePromptInsertCells: () => [],
  useBuiltInPrompts: () => [],
}))

vi.mock("@/components/ui/insertable-textarea", () => ({
  QuickInsertableTextarea: ({
    insertCells: _insertCells,
    ...props
  }: React.ComponentProps<"textarea"> & { insertCells?: unknown }) => <textarea {...props} />,
}))

// The sheet's content is always there; its trigger opens it, which is when the
// component takes the prompt it edits from.
vi.mock("@/components/ui/base-ui/sheet", async () => {
  const { cloneElement, createContext, use } = await import("react")
  const OpenChange = createContext<((open: boolean) => void) | undefined>(undefined)
  const Passthrough = ({ children }: { children: ReactNode }) => <div>{children}</div>

  return {
    Sheet: ({
      children,
      onOpenChange,
    }: {
      children: ReactNode
      onOpenChange?: (open: boolean) => void
    }) => <OpenChange value={onOpenChange}>{children}</OpenChange>,
    SheetTrigger: ({
      render: renderProp,
      children,
    }: {
      render: ReactElement<{ onClick?: () => void }>
      children: ReactNode
    }) => {
      const onOpenChange = use(OpenChange)
      return cloneElement(renderProp, { onClick: () => onOpenChange?.(true) }, children)
    },
    SheetContent: Passthrough,
    SheetHeader: Passthrough,
    SheetTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
    SheetFooter: Passthrough,
    SheetClose: ({ render: renderProp, children }: { render: ReactElement; children: ReactNode }) =>
      cloneElement(renderProp, {}, children),
  }
})

const mine: TranslatePromptObj = {
  id: "p",
  name: "Mine",
  systemPrompt: "My system prompt",
  prompt: "Old text {{input}}",
}

/** The sheet of a prompt the config holds, with a way to change that prompt under it. */
function openSheet(prompt: TranslatePromptObj) {
  testState.config = { promptId: "default", patterns: [prompt] }
  const view = render(<ConfigurePrompt originPrompt={prompt} aria-label="Edit" />)
  /** As when a change from another device lands: the config holds `next`, and the card gets it. */
  const landed = (next: TranslatePromptObj) => {
    testState.config = { promptId: "default", patterns: [next] }
    view.rerender(<ConfigurePrompt originPrompt={next} aria-label="Edit" />)
  }
  return { landed }
}

function open() {
  fireEvent.click(screen.getByRole("button", { name: "Edit" }))
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
}

function rename(name: string) {
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: name } })
}

function writtenPrompt() {
  expect(setConfigMock).toHaveBeenCalledTimes(1)
  return (setConfigMock.mock.calls[0]![0] as typeof testState.config).patterns[0]
}

// The sheet holds a copy of the prompt while it is open. A change of the
// prompt that lands from another device meanwhile is not shown in it, and a
// save must not take it back in a field the user left as it was.
describe("saving a custom prompt that changed under the open sheet", () => {
  beforeEach(() => {
    setConfigMock.mockReset()
  })

  it("writes only the fields the user changed, onto the prompt as it is now", () => {
    const { landed } = openSheet(mine)
    open()

    landed({ ...mine, prompt: "New text from another device {{input}}" })
    rename("Renamed here")
    save()

    expect(writtenPrompt()).toEqual({
      ...mine,
      name: "Renamed here",
      prompt: "New text from another device {{input}}",
    })
  })

  it("changes nothing of the prompt when the user saves with no edit", () => {
    const { landed } = openSheet(mine)
    open()

    const now = { ...mine, name: "Renamed elsewhere", prompt: "New text {{input}}" }
    landed(now)
    save()

    expect(writtenPrompt()).toEqual(now)
  })

  it("takes the user's value of a field both changed", () => {
    const { landed } = openSheet(mine)
    open()

    landed({ ...mine, name: "Renamed elsewhere", systemPrompt: "Another system prompt" })
    rename("Renamed here")
    save()

    expect(writtenPrompt()).toEqual({
      ...mine,
      name: "Renamed here",
      systemPrompt: "Another system prompt",
    })
  })

  it("tells the user's edits from the prompt as the sheet opened with it", () => {
    const { landed } = openSheet(mine)
    // Changed before the sheet opened: it opens with this one.
    const opened = { ...mine, prompt: "Text when the sheet opened {{input}}" }
    landed(opened)
    open()
    expect(screen.getByDisplayValue(opened.prompt)).toBeInTheDocument()

    landed({ ...opened, prompt: "Text that came while it was open {{input}}" })
    rename("Renamed here")
    save()

    expect(writtenPrompt()).toEqual({
      ...mine,
      name: "Renamed here",
      prompt: "Text that came while it was open {{input}}",
    })
  })
})
