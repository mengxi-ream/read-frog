// @vitest-environment jsdom

import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { ActionSelect } from "../action-select"

const dictionary = getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)
const [field] = dictionary.outputSchema
const conflicting = {
  ...dictionary,
  id: "conflicting",
  name: "Conflicting action",
  outputSchema: field ? [field, { ...field, id: "same-name-field" }] : [],
}

function renderSelect(selected: typeof dictionary | null) {
  render(
    <ActionSelect
      actions={[dictionary, conflicting]}
      selected={selected}
      label="Action"
      onSelect={vi.fn<(actionId: string) => void>()}
    />,
  )
  return screen.getByRole("combobox", { name: "Action" })
}

describe("ActionSelect", () => {
  it("shows the picked action", () => {
    const trigger = renderSelect(dictionary)

    expect(trigger).toHaveTextContent(dictionary.name)
    expect(trigger).not.toHaveTextContent("configReference.actionNeedsFix")
  })

  it("asks for a new pick when the picked action is gone", () => {
    expect(renderSelect(null)).toHaveTextContent("configReference.reselect")
  })

  it("shows a picked action whose settings conflict as needing a fix", () => {
    const trigger = renderSelect(conflicting)

    expect(trigger).toHaveTextContent("Conflicting action")
    expect(trigger).toHaveTextContent("configReference.actionNeedsFix")
  })
})
