// @vitest-environment jsdom
import type { LayoutViewProps } from "@read-frog/layout-engine/react"
import { compileLayout } from "@read-frog/layout-engine/core"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { loadLayoutMath } from "@/utils/layout-host/math"
import { buildDictionaryActionLayout } from "@/utils/layout-host/slots"

const layoutViewProps = vi.fn<(props: LayoutViewProps) => void>()

vi.mock("@read-frog/layout-engine/react", () => ({
  LayoutView: (props: LayoutViewProps) => {
    layoutViewProps(props)
    return null
  },
}))

vi.mock("../use-extension-speak-adapter", () => ({
  useExtensionSpeakAdapter: () => ({
    adapter: { play: async () => {}, stop: () => {} },
    labels: {},
  }),
}))

const { CustomActionLayoutView } = await import("../custom-action-layout-view")

describe("customActionLayoutView", () => {
  afterEach(() => {
    cleanup()
    layoutViewProps.mockClear()
  })

  it("lets a layout draw formulas, loading Temml only when one has a formula", () => {
    render(
      <CustomActionLayoutView
        source='<p>{{ ["Formula"] | math }}</p>'
        outputSchema={[{ id: "f", name: "Formula", type: "string", description: "" }]}
        value={{ Formula: "\\(x^2\\)" }}
        selection=""
        targetCode="en"
        status="done"
        theme="light"
      />,
    )

    expect(layoutViewProps).toHaveBeenCalledWith(expect.objectContaining({ math: loadLayoutMath }))
  })

  it("sets the layout direction from its target language", () => {
    const { container, rerender } = render(
      <CustomActionLayoutView
        source="<p>result</p>"
        outputSchema={[]}
        value={{}}
        selection=""
        targetCode="ar"
        status="done"
        theme="light"
      />,
    )

    expect(container.querySelector("[dir='rtl']")).toHaveAttribute("lang", "ar")

    rerender(
      <CustomActionLayoutView
        source="<p>result</p>"
        outputSchema={[]}
        value={{}}
        selection=""
        targetCode="en"
        status="done"
        theme="light"
      />,
    )

    expect(container.querySelector("[dir='ltr']")).toHaveAttribute("lang", "en")
  })

  it("keeps the dictionary term header left to right in an Arabic layout", () => {
    const outputSchema = [
      { id: "default-dictionary-term", name: "Term", type: "string" as const, description: "" },
      {
        id: "default-dictionary-definition",
        name: "Definition",
        type: "string" as const,
        description: "",
      },
    ]
    const source = buildDictionaryActionLayout(outputSchema)
    if (!source) throw new Error("Expected a dictionary layout")

    render(
      <CustomActionLayoutView
        source={source}
        outputSchema={outputSchema}
        value={{}}
        selection=""
        targetCode="ar"
        status="done"
        theme="light"
      />,
    )

    expect(layoutViewProps).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.stringContaining(".rf-d-head,.rf-d-sub{direction:ltr;text-align:left}"),
      }),
    )
    const renderedSource = layoutViewProps.mock.calls[0]?.[0].source
    if (!renderedSource) throw new Error("Expected the layout source to reach the renderer")
    expect(compileLayout(renderedSource).ok).toBe(true)
  })
})
