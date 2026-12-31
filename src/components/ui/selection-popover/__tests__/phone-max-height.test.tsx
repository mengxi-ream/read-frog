// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE } from "@/utils/constants/selection-overlay-layers"
import { SelectionPopover } from ".."

const sidePanel = vi.hoisted(() => ({ isPhone: true }))
vi.mock("@/utils/side-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/side-panel")>()),
  isPhoneOrTabletBrowser: () => sidePanel.isPhone,
}))

function renderPopover(maxHeight?: number) {
  render(
    <SelectionPopover.Root defaultOpen anchor={{ x: 100, y: 100 }}>
      <SelectionPopover.Content maxHeight={maxHeight} data-testid="popover">
        Body
      </SelectionPopover.Content>
    </SelectionPopover.Root>,
  )
  const popover = screen
    .getByTestId("popover")
    .closest<HTMLElement>(`[${SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE}]`)
  return popover?.style.maxHeight
}

afterEach(() => {
  sidePanel.isPhone = true
})

// With the real Rnd, which puts a height of its own over the one in `style`.
it("is no taller on a phone than the caller has room for", () => {
  expect(renderPopover(420)).toBe("420px")
})

it("keeps its own height on a computer", () => {
  sidePanel.isPhone = false
  expect(renderPopover(420)).toBe("100%")
})
