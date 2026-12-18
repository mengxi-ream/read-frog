// @vitest-environment jsdom

import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { FEATURE_IDS } from "@/utils/features"
import {
  buildSimpleModeRowRoute,
  buildSiteIntrosSettingRoute,
  getSimpleModeRowId,
  SIMPLE_MODE_SECTION_ID,
  SITE_INTROS_SECTION_ID,
} from "@/utils/navigation"
import { SimpleModePage } from ".."
import { SEARCH_ITEMS } from "../../../../command-palette/search-items"
import { buildSectionSearch } from "../../../../command-palette/section-scroll"

const { configAtom, writeConfigAtom, siteIntrosAtom } = vi.hoisted(() => ({
  configAtom: {},
  writeConfigAtom: {},
  siteIntrosAtom: {},
}))

vi.mock("jotai", () => ({
  useAtomValue: (atom: object) => {
    if (atom !== configAtom) {
      throw new Error("Unexpected atom")
    }
    return DEFAULT_CONFIG
  },
  useSetAtom: (atom: object) => {
    if (atom !== writeConfigAtom) {
      throw new Error("Unexpected atom")
    }
    return vi.fn<() => Promise<void>>()
  },
  useAtom: (atom: object) => {
    if (atom !== siteIntrosAtom) {
      throw new Error("Unexpected atom")
    }
    return [DEFAULT_CONFIG.siteIntros, vi.fn<() => Promise<void>>()]
  },
}))

vi.mock("@/utils/atoms/config", () => ({
  configAtom,
  writeConfigAtom,
  configFieldsAtomMap: { siteIntros: siteIntrosAtom },
}))

const difficultWords = vi.hoisted(() => ({ access: "allowed" as string | undefined }))
vi.mock("@/utils/difficult-words/tab-state", () => ({
  useDifficultWordsAccess: () => ({ data: difficultWords.access }),
}))

// Part of the accent outline the page draws around the row a link pointed at.
const HIGHLIGHT = "outline-accent/8"

function renderAt(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <SimpleModePage />
    </MemoryRouter>,
  )
}

function highlightedRows() {
  return [...FEATURE_IDS.map(getSimpleModeRowId), SITE_INTROS_SECTION_ID].filter((id) =>
    document.getElementById(id)?.classList.contains(HIGHLIGHT),
  )
}

describe("simple mode page", () => {
  afterEach(() => {
    difficultWords.access = "allowed"
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("opens at its list of switches from its search result, with no row highlighted", () => {
    const item = SEARCH_ITEMS.find((searchItem) => searchItem.sectionId === SIMPLE_MODE_SECTION_ID)!

    renderAt(`${item.route}${buildSectionSearch(SIMPLE_MODE_SECTION_ID)}`)

    // The search scrolls to it.
    expect(document.getElementById(SIMPLE_MODE_SECTION_ID)).toBeInTheDocument()
    expect(highlightedRows()).toEqual([])
  })

  it("highlights the row that a link to a feature's switch points at", () => {
    renderAt(buildSimpleModeRowRoute("videoSubtitles"))

    expect(highlightedRows()).toEqual([getSimpleModeRowId("videoSubtitles")])
  })

  it("has the switch for the cards on websites in a Tips section after the features", () => {
    renderAt(buildSiteIntrosSettingRoute())

    expect(
      screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(["options.simpleMode.features.title", "options.simpleMode.tips.title"])
    const tips = screen.getByRole("heading", { name: "options.simpleMode.tips.title" })
    expect(tips.closest("section")).toContainElement(
      document.getElementById(SITE_INTROS_SECTION_ID),
    )
    // A card's Hide tips lights up this switch, and no feature's row.
    expect(highlightedRows()).toEqual([SITE_INTROS_SECTION_ID])
  })

  it("has difficult words' switch for every account but one it is closed to", () => {
    const row = () => document.getElementById(getSimpleModeRowId("difficultWords"))

    for (const access of ["allowed", "unknown", "signedOut"]) {
      difficultWords.access = access
      const { unmount } = render(
        <MemoryRouter>
          <SimpleModePage />
        </MemoryRouter>,
      )
      expect({ access, shown: row() !== null }).toEqual({ access, shown: true })
      unmount()
    }

    difficultWords.access = "denied"
    renderAt("/advanced/simple-mode")
    expect(row()).toBeNull()
    expect(document.getElementById(getSimpleModeRowId("sidePanel"))).toBeInTheDocument()
  })

  it("has no side panel switch on a phone, which has no side panel", () => {
    const row = () => document.getElementById(getSimpleModeRowId("sidePanel"))
    vi.stubEnv("BROWSER", "safari")
    const { unmount } = renderAt("/advanced/simple-mode")
    expect(row()).toBeInTheDocument()
    unmount()

    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    })
    renderAt("/advanced/simple-mode")
    expect(row()).toBeNull()
    expect(document.getElementById(getSimpleModeRowId("fileTranslation"))).toBeInTheDocument()
  })

  it("finds the cards' switch in the settings search, on this page", () => {
    const item = SEARCH_ITEMS.find((searchItem) => searchItem.sectionId === SITE_INTROS_SECTION_ID)!

    expect(`${item.route}${buildSectionSearch(SITE_INTROS_SECTION_ID)}`).toBe(
      buildSiteIntrosSettingRoute(),
    )
  })
})
