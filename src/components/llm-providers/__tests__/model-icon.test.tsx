// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { ModelIcon } from "../model-icon"

vi.mock("@/utils/content-script/background-asset-url", () => ({
  resolveContentScriptAssetBlob: vi.fn<(url: string) => Promise<Blob | null>>(),
  shouldProxyAssetUrl: () => false,
}))

function getFrog(container: HTMLElement) {
  return container.querySelector<HTMLImageElement>('[data-slot="model-icon-badge"]')
}

describe("ModelIcon", () => {
  it("treats a vendor the extension has no logo for as unknown", () => {
    const { container } = render(<ModelIcon vendor="acme" name="Acme 1" theme="light" />)

    expect(screen.getByRole("img", { name: "Acme 1" }).getAttribute("src")).toMatch(
      /read-frog-provider/,
    )
    expect(getFrog(container)).toBeNull()
  })
})
