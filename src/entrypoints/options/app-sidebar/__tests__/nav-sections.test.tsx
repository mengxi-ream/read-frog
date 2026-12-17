// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react"
import type { Config } from "@/types/config/config"
import { render, screen } from "@testing-library/react"
import * as React from "react"
import { MemoryRouter } from "react-router"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { setFeatureOn } from "@/utils/features"
import { LearnNav } from "../learn-nav"
import { ReadAndTranslateNav } from "../read-and-translate-nav"
import { SettingsNav } from "../settings-nav"
import { ToolsNav } from "../tools-nav"

const state = vi.hoisted(() => ({
  config: undefined as unknown as Config,
  difficultWordsOpen: true,
}))

vi.mock("jotai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("jotai")>()),
  useAtomValue: () => state.config,
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
}))

vi.mock("../../pages/difficult-words/access", () => ({
  DIFFICULT_WORDS_ROUTE: "/difficult-words",
  useIsDifficultWordsOpen: () => state.difficultWordsOpen,
}))

vi.mock("@/components/ui/base-ui/sidebar", () => {
  const Pass = ({ children }: { children: ReactNode }) => <>{children}</>
  const Button = ({
    children,
    render: renderElement,
    isActive,
  }: {
    children: ReactNode
    render?: ReactElement<{ children?: ReactNode }>
    isActive?: boolean
  }) =>
    React.cloneElement(
      renderElement ?? <button type="button" />,
      { "aria-current": isActive ? "page" : undefined } as object,
      children,
    )
  return {
    SidebarGroup: Pass,
    SidebarGroupContent: Pass,
    SidebarGroupLabel: Pass,
    SidebarMenu: ({ children }: { children: ReactNode }) => <ul>{children}</ul>,
    SidebarMenuItem: ({ children }: { children: ReactNode }) => <li>{children}</li>,
    SidebarMenuButton: Button,
    SidebarMenuSub: ({ children }: { children: ReactNode }) => <ul>{children}</ul>,
    SidebarMenuSubItem: ({ children }: { children: ReactNode }) => <li>{children}</li>,
    SidebarMenuSubButton: Button,
  }
})

function renderAt(pathname: string, nav: ReactElement) {
  return render(<MemoryRouter initialEntries={[pathname]}>{nav}</MemoryRouter>)
}

function linkTargets() {
  return screen.getAllByRole("link").map((link) => link.getAttribute("href"))
}

function merge(base: unknown, patch: unknown): unknown {
  if (typeof patch !== "object" || patch === null) return patch
  const result: Record<string, unknown> = { ...(base as Record<string, unknown> | undefined) }
  for (const [key, value] of Object.entries(patch)) result[key] = merge(result[key], value)
  return result
}

function withFeaturesOff(...ids: Parameters<typeof setFeatureOn>[0][]): Config {
  return ids.reduce<Config>(
    (config, id) => merge(config, setFeatureOn(id, false)) as Config,
    DEFAULT_CONFIG,
  )
}

beforeEach(() => {
  state.config = DEFAULT_CONFIG
  state.difficultWordsOpen = true
})

describe("Read & Translate", () => {
  it("lists what is being read, with PDFs and Ebooks on one File Translation row", () => {
    renderAt("/preference", <ReadAndTranslateNav />)

    expect(linkTargets()).toEqual([
      "/page-translation",
      "/video-subtitles",
      "/file-translation",
      "/input-translation",
    ])
  })

  it("keeps a page's row lit on the pages drilled into from it", () => {
    renderAt("/page-translation/prompts", <ReadAndTranslateNav />)

    expect(screen.getByRole("link", { name: "options.translation.title" })).toHaveAttribute(
      "aria-current",
      "page",
    )
  })

  it("drops the rows of features simple mode turned off", () => {
    state.config = withFeaturesOff("videoSubtitles", "inputTranslation")
    renderAt("/preference", <ReadAndTranslateNav />)

    expect(linkTargets()).toEqual(["/page-translation", "/file-translation"])
  })

  it("drops File Translation while simple mode has it off", () => {
    state.config = withFeaturesOff("fileTranslation")
    renderAt("/preference", <ReadAndTranslateNav />)

    expect(linkTargets()).toEqual(["/page-translation", "/video-subtitles", "/input-translation"])
  })
})

describe("Tools", () => {
  it("has Chat while the side panel is on, and difficult words no more", () => {
    renderAt("/preference", <ToolsNav />)

    expect(screen.getByText("options.chat.title")).toBeInTheDocument()
    expect(screen.queryByText("options.difficultWords.title")).not.toBeInTheDocument()
  })

  it("drops Chat while simple mode has the side panel off", () => {
    state.config = withFeaturesOff("sidePanel")
    renderAt("/preference", <ToolsNav />)

    expect(screen.queryByText("options.chat.title")).not.toBeInTheDocument()
  })

  it("drops the Overlay Tools group once simple mode turned off all three of its pages", () => {
    state.config = withFeaturesOff("floatingButton", "selectionToolbar", "contextMenu")
    renderAt("/preference", <ToolsNav />)

    expect(screen.queryByText("options.overlayTools.title")).not.toBeInTheDocument()
    expect(screen.getByText("options.tts.title")).toBeInTheDocument()
  })
})

describe("Learn", () => {
  it("lists difficult words first, then the notebase page and the page for connecting AI assistants", () => {
    renderAt("/preference", <LearnNav />)

    expect(linkTargets()).toEqual(["/difficult-words", "/notebase", "/mcp"])
  })

  it("drops difficult words for an account it is closed to, or while simple mode has it off", () => {
    state.difficultWordsOpen = false
    const { unmount } = renderAt("/preference", <LearnNav />)
    expect(linkTargets()).toEqual(["/notebase", "/mcp"])
    unmount()

    state.difficultWordsOpen = true
    state.config = withFeaturesOff("difficultWords")
    renderAt("/preference", <LearnNav />)
    expect(linkTargets()).toEqual(["/notebase", "/mcp"])
  })

  it("lights the row of the page that is open", () => {
    renderAt("/mcp", <LearnNav />)

    expect(screen.getByRole("link", { name: /options\.mcp\.title/ })).toHaveAttribute(
      "aria-current",
      "page",
    )
    expect(screen.getByRole("link", { name: "options.notebase.title" })).not.toHaveAttribute(
      "aria-current",
    )
  })
})

describe("Settings", () => {
  it("lists Usage, API Providers and Preference, with Shortcuts no longer among them", () => {
    renderAt("/usage", <SettingsNav />)

    expect(linkTargets()).toEqual(["/usage", "/api-providers", "/preference"])
    expect(screen.getByText("options.advanced.title")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "options.usage.title" })).toHaveAttribute(
      "aria-current",
      "page",
    )
  })

  it("marks Preference as the page the options page opens on, and while Shortcuts is open", () => {
    for (const pathname of ["/", "/preference/shortcuts"]) {
      const { unmount } = renderAt(pathname, <SettingsNav />)
      expect(screen.getByRole("link", { name: "options.preference.title" })).toHaveAttribute(
        "aria-current",
        "page",
      )
      expect(screen.getByRole("link", { name: "options.usage.title" })).not.toHaveAttribute(
        "aria-current",
      )
      unmount()
    }
  })

  it("opens the Advanced group on one of its pages", () => {
    renderAt("/advanced/simple-mode", <SettingsNav />)

    expect(screen.getByRole("link", { name: "options.simpleMode.title" })).toHaveAttribute(
      "aria-current",
      "page",
    )
  })
})
