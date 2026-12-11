// @vitest-environment jsdom
import type { ProviderConfig } from "@/types/config/provider"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/base-ui/tooltip"
import { i18n } from "@/utils/i18n"
import {
  SelectionToolbarFooterContent,
  SelectionToolbarProviderSelect,
} from "../selection-toolbar-footer-content"

vi.mock("@/components/llm-providers/provider-selector", () => ({
  default: ({
    className,
    onChange,
    providers,
    value,
  }: {
    className?: string
    onChange: (id: string) => void
    providers: ProviderConfig[]
    value: string
  }) => {
    const nextProvider = providers.find((provider) => provider.id !== value)

    return (
      <button
        type="button"
        data-testid="provider-selector"
        className={className}
        onClick={() => {
          if (nextProvider) {
            onChange(nextProvider.id)
          }
        }}
      >
        {value}
      </button>
    )
  },
}))

describe("selectionToolbarFooterContent", () => {
  const providers: ProviderConfig[] = [
    {
      id: "google-translate-default",
      name: "Google Translate",
      enabled: true,
      provider: "google-translate",
    },
    {
      id: "deepl-default",
      name: "DeepL",
      enabled: true,
      provider: "deepl",
      apiKey: "test-key",
    },
  ]

  it("renders the host's start slot and forwards footer actions", async () => {
    const onProviderChange = vi.fn<(...args: any[]) => any>()
    const onRegenerate = vi.fn<(...args: any[]) => any>()

    render(
      <TooltipProvider>
        <SelectionToolbarFooterContent
          start={
            <SelectionToolbarProviderSelect
              providers={providers}
              value="google-translate-default"
              onChange={onProviderChange}
            />
          }
          paragraphsText="Context text"
          titleText="Page Title"
          onRegenerate={onRegenerate}
        >
          <button type="button">Save to Notebase</button>
        </SelectionToolbarFooterContent>
      </TooltipProvider>,
    )

    fireEvent.click(screen.getByTestId("provider-selector"))
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "action.viewContextDetails" }))
      await Promise.resolve()
    })

    expect(onProviderChange).toHaveBeenCalledWith("deepl-default")
    expect(screen.getByText(i18n.t("action.contextDetailsTitleLabel"))).toBeInTheDocument()
    expect(screen.getByText(i18n.t("action.contextDetailsParagraphsLabel"))).toBeInTheDocument()
    expect(screen.getByText("Page Title")).toBeInTheDocument()
    expect(screen.getByText("Context text")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Save to Notebase" })).toBeInTheDocument()
    const contextPreview = screen
      .getByText("Context text")
      .closest("[data-slot='selection-toolbar-footer-preview-value']")

    expect(contextPreview).toHaveClass("max-h-36", "overflow-y-auto", "break-words")
    expect(contextPreview?.className).toContain("[overflow-wrap:anywhere]")

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "action.regenerate" }))
      await Promise.resolve()
    })

    expect(onRegenerate).toHaveBeenCalledTimes(1)
  })

  it("styles Regenerate from the host's class", () => {
    render(
      <TooltipProvider>
        <SelectionToolbarFooterContent
          paragraphsText={null}
          titleText=""
          onRegenerate={vi.fn<(...args: any[]) => any>()}
          regenerateClassName="border-accent/50"
        />
      </TooltipProvider>,
    )

    expect(screen.getByRole("button", { name: "action.regenerate" })).toHaveClass(
      "border-accent/50",
    )
  })

  it("shows placeholders when title and context are empty", async () => {
    render(
      <TooltipProvider>
        <SelectionToolbarFooterContent
          paragraphsText={null}
          titleText=""
          onRegenerate={vi.fn<(...args: any[]) => any>()}
        />
      </TooltipProvider>,
    )

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "action.viewContextDetails" }))
      await Promise.resolve()
    })

    expect(screen.getAllByText("—")).toHaveLength(2)
  })
})
