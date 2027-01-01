// @vitest-environment jsdom
import type { MangaPageView } from "../../controller"
import { render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { MangaPageBars } from "../page-bars"

const { snapshot } = vi.hoisted(() => ({ snapshot: { pages: [] as MangaPageView[] } }))

vi.mock("../../controller", () => ({ getMangaController: () => ({}) }))
vi.mock("../use-manga", () => ({ useMangaSnapshot: () => snapshot }))
vi.mock("../../../main", () => ({ shadowWrapper: null }))
vi.mock("@/components/providers/theme-provider", () => ({ useTheme: () => ({ theme: "light" }) }))

it.each<[string, Partial<MangaPageView>, boolean]>([
  ["see-through on a finished page", {}, true],
  ["solid on one that just finished", { justDone: true }, false],
  ["solid while the original shows", { original: "kept" }, false],
  ["solid on one being translated", { status: "working" }, false],
  ["solid on one in the line", { status: "queued", startsAt: 0 }, false],
  ["solid on one that failed", { status: "failed" }, false],
])("is %s", (_, page, isSeeThrough) => {
  const slot = document.body.appendChild(document.createElement("div"))
  snapshot.pages = [
    {
      id: "1",
      status: "done",
      startsAt: null,
      slot,
      barOut: true,
      justDone: false,
      original: null,
      needsReload: false,
      ...page,
    },
  ]
  render(<MangaPageBars />)
  const { classList } = screen.getByTestId("manga-page-bar")
  expect(classList.contains("opacity-70")).toBe(isSeeThrough)
})
