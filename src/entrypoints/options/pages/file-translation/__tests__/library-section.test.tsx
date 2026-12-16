// @vitest-environment jsdom
import type { EbookListItem } from "@read-frog/api-contract"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LibraryActions } from "../library-section"

vi.mock("@/env", () => ({
  env: { WXT_WEBSITE_URL: "https://www.readfrog.app" },
}))

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string, args?: unknown[]) => (args ? `${key}(${args.join(",")})` : key) },
}))

const session = vi.hoisted(() => ({
  value: { data: null, isPending: false, error: null } as {
    data: { user: { id: string } } | null
    isPending: boolean
    error: { status: number } | null
  },
}))

vi.mock("@/utils/auth/auth-client", () => ({
  authClient: { useSession: () => session.value },
}))

const listEbooks = vi.hoisted(() => vi.fn<() => Promise<{ items: EbookListItem[] }>>())

vi.mock("@/utils/orpc/client", () => ({
  orpc: {
    ebook: {
      list: {
        queryKey: () => ["ebook", "list"],
        queryOptions: (options: { queryKey: unknown[]; enabled: boolean }) => ({
          queryKey: options.queryKey,
          enabled: options.enabled,
          queryFn: () => listEbooks(),
        }),
      },
    },
  },
}))

function book(overrides: Partial<EbookListItem>): EbookListItem {
  return {
    id: "book",
    catalogBookId: null,
    title: "Pride and Prejudice",
    author: "Jane Austen",
    language: "en",
    fileByteSize: 1000,
    status: "ready",
    progressFraction: 0,
    lastReadAt: null,
    coverUrl: null,
    createdAt: new Date("2026-11-01"),
    updatedAt: new Date("2026-11-01"),
    ...overrides,
  }
}

function renderActions() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <LibraryActions />
    </QueryClientProvider>,
  )
}

function signIn() {
  session.value = { data: { user: { id: "user-1" } }, isPending: false, error: null }
}

beforeEach(() => {
  session.value = { data: null, isPending: false, error: null }
  listEbooks.mockReset()
})

describe("the Ebooks card's actions", () => {
  it("asks a signed-out reader to upload a book, and asks the server nothing", async () => {
    renderActions()

    expect(
      await screen.findByRole("link", { name: "options.ebooks.library.upload" }),
    ).toHaveAttribute("href", "https://www.readfrog.app/epub-reader")
    expect(screen.queryByRole("link", { name: "options.ebooks.library.open" })).toBeNull()
    expect(listEbooks).not.toHaveBeenCalled()
  })

  it("treats a session request that answers 401 as signed out", async () => {
    session.value = { data: null, isPending: false, error: { status: 401 } }
    renderActions()

    expect(await screen.findByRole("link", { name: "options.ebooks.library.upload" })).toBeVisible()
  })

  it("says nothing about the library when the session can't be loaded", async () => {
    session.value = { data: null, isPending: false, error: { status: 500 } }
    renderActions()

    expect(await screen.findByRole("link", { name: "options.ebooks.library.open" })).toBeVisible()
    expect(screen.queryByRole("link", { name: "options.ebooks.library.upload" })).toBeNull()
    expect(listEbooks).not.toHaveBeenCalled()
  })

  it("goes back to the book read last, not a newer one or one still uploading", async () => {
    signIn()
    listEbooks.mockResolvedValue({
      items: [
        book({ id: "uploading", title: "Uploading", status: "pending", createdAt: new Date() }),
        book({ id: "unread", title: "Unread", createdAt: new Date("2026-12-01") }),
        book({
          id: "earlier",
          title: "Earlier",
          lastReadAt: new Date("2026-11-20"),
        }),
        book({
          id: "last",
          title: "Read last",
          progressFraction: 0.42,
          lastReadAt: new Date("2026-12-05"),
        }),
      ],
    })
    renderActions()

    expect(await screen.findByText("Read last")).toBeInTheDocument()
    expect(
      screen.getByText("Jane Austen · options.ebooks.library.progress(42)"),
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "options.ebooks.library.continue" })).toHaveAttribute(
      "href",
      "https://www.readfrog.app/ebooks/last",
    )
    expect(screen.getByRole("link", { name: "options.ebooks.library.open" })).toHaveAttribute(
      "href",
      "https://www.readfrog.app/ebooks",
    )
    expect(screen.queryByRole("link", { name: "options.ebooks.library.upload" })).toBeNull()
  })

  it("starts the newest book when none has been opened yet", async () => {
    signIn()
    listEbooks.mockResolvedValue({
      items: [
        book({ id: "older", title: "Older" }),
        book({ id: "newer", title: "Newer", author: null, createdAt: new Date("2026-12-01") }),
      ],
    })
    renderActions()

    expect(await screen.findByText("Newer")).toBeInTheDocument()
    expect(screen.getByText("options.ebooks.library.progress(0)")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "options.ebooks.library.start" })).toHaveAttribute(
      "href",
      "https://www.readfrog.app/ebooks/newer",
    )
  })

  it("asks a signed-in reader with no book ready to upload one", async () => {
    signIn()
    listEbooks.mockResolvedValue({ items: [book({ status: "pending" })] })
    renderActions()

    expect(await screen.findByRole("link", { name: "options.ebooks.library.upload" })).toBeVisible()
  })

  it("says nothing about the library when it can't be loaded, and still links to it", async () => {
    signIn()
    listEbooks.mockRejectedValue(new Error("offline"))
    renderActions()

    expect(await screen.findByRole("link", { name: "options.ebooks.library.open" })).toBeVisible()
    expect(screen.queryByRole("link", { name: "options.ebooks.library.upload" })).toBeNull()
  })
})
