// @vitest-environment jsdom
import type { ReactNode } from "react"
import type { Plan } from "@/components/badges/plan-badge"
import type { AccountAudience } from "@/components/user-account-menu/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { WhatsNewFooter } from "../whats-new-footer"

const getBlogLocaleFromUILanguageMock = vi.fn<(...args: any[]) => any>(() => "zh")
const getLastViewedBlogDateMock = vi.fn<(...args: any[]) => any>()
const getLatestBlogDateMock = vi.fn<(...args: any[]) => any>()
const saveLastViewedBlogDateMock = vi.fn<(...args: any[]) => any>()
const useAccountAudienceMock = vi.fn<() => AccountAudience | null | undefined>(() => "guest")
const useGiftDialogHoldsWhatsNewMock = vi.fn<() => boolean>(() => false)

vi.mock("#imports", () => ({
  i18n: {
    t: (key: string) => key,
  },
}))

vi.mock("jotai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("jotai")>()),
  useAtomValue: () => "zh-CN",
}))

vi.mock("@/components/ui/base-ui/sidebar", () => ({
  SidebarMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SidebarMenuButton: ({ children, ...props }: React.ComponentProps<"button">) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  SidebarMenuItem: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

vi.mock("@/components/ui/base-ui/popover", async () => {
  const React = await import("react")

  interface PopoverContextValue {
    open: boolean
    onOpenChange?: (open: boolean) => void
  }

  const PopoverContext = React.createContext<PopoverContextValue | null>(null)

  function usePopoverContext() {
    const context = React.use(PopoverContext)
    if (!context) {
      throw new Error("Popover components must be used within Popover.")
    }
    return context
  }

  function Popover({
    children,
    open = false,
    onOpenChange,
  }: {
    children: ReactNode
    open?: boolean
    onOpenChange?: (open: boolean) => void
  }) {
    const contextValue = React.useMemo(() => ({ open, onOpenChange }), [open, onOpenChange])
    return <PopoverContext value={contextValue}>{children}</PopoverContext>
  }

  function PopoverTrigger({
    children,
    render: renderElement,
  }: {
    children: ReactNode
    render?: React.ReactElement<React.ComponentProps<"button">>
  }) {
    const { open, onOpenChange } = usePopoverContext()

    if (renderElement && React.isValidElement(renderElement)) {
      const originalOnClick = renderElement.props.onClick

      // eslint-disable-next-line react/no-clone-element
      return React.cloneElement(renderElement, {
        children,
        onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
          originalOnClick?.(event)
          onOpenChange?.(!open)
        },
      })
    }

    return (
      <button type="button" onClick={() => onOpenChange?.(!open)}>
        {children}
      </button>
    )
  }

  function PopoverContent({ children }: { children: ReactNode }) {
    const { open } = usePopoverContext()
    return open ? <div data-testid="whats-new-popover-content">{children}</div> : null
  }

  return {
    Popover,
    PopoverContent,
    PopoverDescription: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    PopoverHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    PopoverTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    PopoverTrigger,
  }
})

vi.mock("@/components/user-account-menu/shared", () => ({
  useAccountAudience: () => useAccountAudienceMock(),
  // Derived as the real hook derives it.
  useResolvedAccountPlan: () => {
    const audience = useAccountAudienceMock()
    return audience === "guest" ? null : audience
  },
}))

vi.mock("../../pages/gift/use-gift-status", () => ({
  useGiftDialogHoldsWhatsNew: () => useGiftDialogHoldsWhatsNewMock(),
}))

vi.mock("@/utils/blog", async () => {
  return {
    buildBilibiliEmbedUrl: vi.fn<(...args: any[]) => any>(() => null),
    getBlogLocaleFromUILanguage: (...args: unknown[]) => getBlogLocaleFromUILanguageMock(...args),
    getLastViewedBlogDate: (...args: unknown[]) => getLastViewedBlogDateMock(...args),
    getLatestBlogDate: (...args: unknown[]) => getLatestBlogDateMock(...args),
    hasNewBlogPost: (latestViewedDate: Date | null, latestDate: Date | null) => {
      if (!latestDate) {
        return false
      }

      if (!latestViewedDate) {
        return true
      }

      return latestDate > latestViewedDate
    },
    saveLastViewedBlogDate: (...args: unknown[]) => saveLastViewedBlogDateMock(...args),
  }
})

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })

  return {
    promise,
    resolve,
  }
}

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 0,
        retry: false,
      },
    },
  })
}

function renderWhatsNewFooter() {
  const queryClient = createQueryClient()
  // A fresh element each call: re-rendering the same one lets React skip the component.
  const ui = () => (
    <QueryClientProvider client={queryClient}>
      <WhatsNewFooter />
    </QueryClientProvider>
  )
  const result = render(ui())

  return {
    queryClient,
    ...result,
    rerender: () => result.rerender(ui()),
  }
}

const latestBlogPost = {
  date: new Date("2026-03-20T12:00:00.000Z"),
  description: "Latest updates",
  imageUrl: "https://www.readfrog.app/blog/landing-page-refresh/cover-en.png",
  title: "Spring release",
  url: "/blog/spring-release",
}

const promotionPost = { ...latestBlogPost, type: "promotion" }

afterEach(() => {
  vi.clearAllMocks()
  useAccountAudienceMock.mockReturnValue("guest")
  useGiftDialogHoldsWhatsNewMock.mockReturnValue(false)
})

describe("whatsNewFooter", () => {
  it("auto-opens and marks the post as viewed when unread status arrives after the post", async () => {
    const latestBlogPostDeferred = createDeferred<typeof latestBlogPost | null>()
    const lastViewedDateDeferred = createDeferred<Date | null>()

    getLatestBlogDateMock.mockReturnValueOnce(latestBlogPostDeferred.promise)
    getLastViewedBlogDateMock
      .mockReturnValueOnce(lastViewedDateDeferred.promise)
      .mockResolvedValueOnce(latestBlogPost.date)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    renderWhatsNewFooter()

    await waitFor(() => {
      expect(getBlogLocaleFromUILanguageMock).toHaveBeenCalledWith("zh-CN")
      expect(getLatestBlogDateMock).toHaveBeenCalledWith(
        "https://www.readfrog.app/api/blog/latest",
        "zh",
        expect.stringMatching(/^\d+\.\d+\.\d+$/),
        "guest",
      )
    })

    await act(async () => {
      latestBlogPostDeferred.resolve(latestBlogPost)
    })

    await screen.findByRole("button", { name: "options.whatsNew.title" })
    expect(screen.queryByTestId("whats-new-popover-content")).not.toBeInTheDocument()
    expect(saveLastViewedBlogDateMock).not.toHaveBeenCalled()

    await act(async () => {
      lastViewedDateDeferred.resolve(null)
    })

    await screen.findByTestId("whats-new-popover-content")
    await waitFor(() => {
      expect(saveLastViewedBlogDateMock).toHaveBeenCalledTimes(1)
      expect(saveLastViewedBlogDateMock).toHaveBeenCalledWith(latestBlogPost.date)
    })
  })

  it("does not auto-open or mark the post as viewed when it is already read", async () => {
    getLatestBlogDateMock.mockResolvedValue(latestBlogPost)
    getLastViewedBlogDateMock.mockResolvedValue(new Date("2026-03-21T12:00:00.000Z"))
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    renderWhatsNewFooter()

    await screen.findByRole("button", { name: "options.whatsNew.title" })
    await act(async () => {
      await Promise.resolve()
    })

    expect(screen.queryByTestId("whats-new-popover-content")).not.toBeInTheDocument()
    expect(saveLastViewedBlogDateMock).not.toHaveBeenCalled()
  })

  it("marks the post as viewed after a manual open once the unread query finishes", async () => {
    const lastViewedDateDeferred = createDeferred<Date | null>()

    getLatestBlogDateMock.mockResolvedValue(latestBlogPost)
    getLastViewedBlogDateMock
      .mockReturnValueOnce(lastViewedDateDeferred.promise)
      .mockResolvedValueOnce(latestBlogPost.date)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    renderWhatsNewFooter()

    const trigger = await screen.findByRole("button", { name: "options.whatsNew.title" })
    fireEvent.click(trigger)

    expect(await screen.findByTestId("whats-new-popover-content")).toBeInTheDocument()
    expect(saveLastViewedBlogDateMock).not.toHaveBeenCalled()

    await act(async () => {
      lastViewedDateDeferred.resolve(null)
    })

    await waitFor(() => {
      expect(saveLastViewedBlogDateMock).toHaveBeenCalledTimes(1)
      expect(saveLastViewedBlogDateMock).toHaveBeenCalledWith(latestBlogPost.date)
    })
  })

  it.each<Plan>(["pro", "ultra"])(
    "does not auto-open or mark a promotion as viewed for %s accounts",
    async (plan) => {
      useAccountAudienceMock.mockReturnValue(plan)
      getLatestBlogDateMock.mockResolvedValue(promotionPost)
      getLastViewedBlogDateMock.mockResolvedValue(null)
      saveLastViewedBlogDateMock.mockResolvedValue(undefined)

      renderWhatsNewFooter()

      await screen.findByRole("button", { name: "options.whatsNew.title" })
      await act(async () => {
        await Promise.resolve()
      })

      expect(screen.queryByTestId("whats-new-popover-content")).not.toBeInTheDocument()
      expect(saveLastViewedBlogDateMock).not.toHaveBeenCalled()
    },
  )

  it("asks for nothing while the plan loads, and opens a promotion once it turns out free", async () => {
    useAccountAudienceMock.mockReturnValue(undefined)
    getLatestBlogDateMock.mockResolvedValue(promotionPost)
    getLastViewedBlogDateMock.mockResolvedValue(null)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    const { rerender } = renderWhatsNewFooter()

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(getLatestBlogDateMock).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "options.whatsNew.title" })).not.toBeInTheDocument()

    useAccountAudienceMock.mockReturnValue("free")
    rerender()

    expect(await screen.findByTestId("whats-new-popover-content")).toBeInTheDocument()
    expect(getLatestBlogDateMock).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      "zh",
      expect.any(String),
      "free",
    )
  })

  it("asks for posts meant for everyone when it cannot tell who is reading", async () => {
    useAccountAudienceMock.mockReturnValue(null)
    getLatestBlogDateMock.mockResolvedValue({ ...latestBlogPost, type: "update" })
    getLastViewedBlogDateMock.mockResolvedValue(null)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    renderWhatsNewFooter()

    expect(await screen.findByTestId("whats-new-popover-content")).toBeInTheDocument()
    expect(getLatestBlogDateMock).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      "zh",
      expect.any(String),
      undefined,
    )
  })

  it("asks again and shows the new plan's post once the plan changes", async () => {
    useAccountAudienceMock.mockReturnValue("free")
    getLatestBlogDateMock.mockImplementation(async (...args: unknown[]) =>
      args[3] === "pro"
        ? { ...latestBlogPost, title: "For Pro", type: "update" }
        : { ...latestBlogPost, title: "For Free", type: "update" },
    )
    getLastViewedBlogDateMock.mockResolvedValue(null)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    const { rerender } = renderWhatsNewFooter()
    expect(await screen.findByText("For Free")).toBeInTheDocument()

    useAccountAudienceMock.mockReturnValue("pro")
    rerender()

    expect(await screen.findByText("For Pro")).toBeInTheDocument()
    expect(getLatestBlogDateMock.mock.calls.map((args) => args[3])).toEqual(["free", "pro"])
  })

  it("auto-opens a non-promotion post for paid accounts", async () => {
    useAccountAudienceMock.mockReturnValue("ultra")
    getLatestBlogDateMock.mockResolvedValue({ ...latestBlogPost, type: "update" })
    getLastViewedBlogDateMock.mockResolvedValue(null)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    renderWhatsNewFooter()

    expect(await screen.findByTestId("whats-new-popover-content")).toBeInTheDocument()
  })

  it("keeps the card open while a signed-out session is read again", async () => {
    getLatestBlogDateMock.mockResolvedValue({ ...latestBlogPost, type: "update" })
    getLastViewedBlogDateMock.mockResolvedValue(null)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    const { rerender } = renderWhatsNewFooter()
    expect(await screen.findByTestId("whats-new-popover-content")).toBeInTheDocument()
    const trigger = screen.getByRole("button", { name: "options.whatsNew.title" })

    // better-auth reads a signed-out session again as pending, as when the tab is shown again.
    useAccountAudienceMock.mockReturnValue(undefined)
    rerender()
    useAccountAudienceMock.mockReturnValue("guest")
    rerender()

    expect(screen.getByRole("button", { name: "options.whatsNew.title" })).toBe(trigger)
    expect(screen.getByTestId("whats-new-popover-content")).toBeInTheDocument()
    expect(getLatestBlogDateMock).toHaveBeenCalledOnce()
  })

  it.each([
    ["a sale", { type: "promotion", date: new Date("2026-03-25T12:00:00.000Z") }],
    ["an older post already read", { type: "update", date: new Date("2026-03-01T12:00:00.000Z") }],
  ])(
    "does not carry an open card over to the new plan's newest post when it is %s",
    async (_, proPost) => {
      let lastViewed: Date | null = null
      getLastViewedBlogDateMock.mockImplementation(async () => lastViewed)
      saveLastViewedBlogDateMock.mockImplementation(async (date: Date) => {
        lastViewed = date
      })
      useAccountAudienceMock.mockReturnValue("free")
      getLatestBlogDateMock.mockImplementation(async (...args: unknown[]) =>
        args[3] === "pro"
          ? { ...latestBlogPost, ...proPost, title: "For Pro", url: "/blog/for-pro" }
          : { ...latestBlogPost, title: "For Free", url: "/blog/for-free", type: "update" },
      )

      const { rerender } = renderWhatsNewFooter()
      expect(await screen.findByText("For Free")).toBeInTheDocument()
      await waitFor(() => expect(saveLastViewedBlogDateMock).toHaveBeenCalledOnce())

      // Upgraded in another tab while the card stayed open.
      useAccountAudienceMock.mockReturnValue("pro")
      rerender()
      await waitFor(() => expect(getLatestBlogDateMock).toHaveBeenCalledTimes(2))
      await screen.findByRole("button", { name: "options.whatsNew.title" })
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })

      expect(screen.queryByTestId("whats-new-popover-content")).not.toBeInTheDocument()
      expect(saveLastViewedBlogDateMock).toHaveBeenCalledOnce()
    },
  )

  it("stays shut while the gift dialog holds it, and opens once it lets go", async () => {
    useGiftDialogHoldsWhatsNewMock.mockReturnValue(true)
    getLatestBlogDateMock.mockResolvedValue({ ...latestBlogPost, type: "update" })
    getLastViewedBlogDateMock.mockResolvedValue(null)
    saveLastViewedBlogDateMock.mockResolvedValue(undefined)

    const { rerender } = renderWhatsNewFooter()

    await screen.findByRole("button", { name: "options.whatsNew.title" })
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByTestId("whats-new-popover-content")).not.toBeInTheDocument()
    // Left unread, so the next visit still opens it.
    expect(saveLastViewedBlogDateMock).not.toHaveBeenCalled()

    useGiftDialogHoldsWhatsNewMock.mockReturnValue(false)
    rerender()

    expect(await screen.findByTestId("whats-new-popover-content")).toBeInTheDocument()
  })
})
