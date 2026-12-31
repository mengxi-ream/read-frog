// @vitest-environment jsdom

import { render } from "@testing-library/react"
import { MemoryRouter } from "react-router"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { getSimpleModeRowId } from "@/utils/navigation"
import { SimpleModePage } from ".."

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

const mangaAccess = vi.hoisted(() => ({ allowed: false }))
vi.mock("@/hooks/use-manga-access", () => ({ useMangaAccess: () => mangaAccess }))

function renderAt(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <SimpleModePage />
    </MemoryRouter>,
  )
}

describe("simple mode page", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    mangaAccess.allowed = false
  })

  it("has manga translation's switch only for an account the server lets use it", () => {
    const row = () => document.getElementById(getSimpleModeRowId("manga"))
    const { unmount } = renderAt("/advanced/simple-mode")
    expect(row()).toBeNull()
    unmount()

    mangaAccess.allowed = true
    renderAt("/advanced/simple-mode")
    expect(row()).toBeInTheDocument()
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
})
