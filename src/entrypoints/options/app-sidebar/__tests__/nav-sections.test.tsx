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

describe("Learn", () => {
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
})
