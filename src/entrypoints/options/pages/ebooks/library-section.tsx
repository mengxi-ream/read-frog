import type { EbookListItem } from "@read-frog/api-contract"
import { useQuery } from "@tanstack/react-query"
import { IconSvg } from "@/components/icons/animated/animated-icon"
import { book as bookIcon } from "@/components/icons/animated/defs"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/base-ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/base-ui/item"
import { Skeleton } from "@/components/ui/base-ui/skeleton"
import { authClient } from "@/utils/auth/auth-client"
import { i18n } from "@/utils/i18n"
import { orpc } from "@/utils/orpc/client"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { WebsiteLink } from "../../components/website-link"

/** The website's EPUB reader page: open to everyone, it uploads a book and opens it. */
export const EPUB_READER_PATH = "/epub-reader"
/** The signed-in reader's library on the website; a book opens at `/ebooks/<id>`. */
const LIBRARY_PATH = "/ebooks"

export type LibraryState =
  | { kind: "loading" }
  /** Signed out, or no book that has finished uploading. */
  | { kind: "empty" }
  | { kind: "book"; book: EbookListItem }
  /** The session or the list couldn't be loaded, so nothing is said about what is in it. */
  | { kind: "unavailable" }

/**
 * The book to go back to: the one read last, or with none opened yet, the newest. A book still
 * uploading can't be opened, so it doesn't count.
 */
export function pickBookToContinue(items: readonly EbookListItem[]) {
  const time = (date: Date | null) => date?.getTime() ?? Number.NEGATIVE_INFINITY
  return items
    .filter((item) => item.status === "ready")
    .toSorted(
      (a, b) =>
        time(b.lastReadAt) - time(a.lastReadAt) || b.createdAt.getTime() - a.createdAt.getTime(),
    )[0]
}

/** Scoped by user id like `useGiftStatus`, so another sign-in never sees this account's books. */
function useLibraryState(): LibraryState {
  const {
    data: session,
    isPending: isSessionPending,
    error: sessionError,
  } = authClient.useSession()
  const userId = session?.user?.id
  const input = {}
  const query = useQuery(
    orpc.ebook.list.queryOptions({
      input,
      queryKey: [...orpc.ebook.list.queryKey({ input }), userId ?? "guest"],
      enabled: userId !== undefined,
      retry: false,
      staleTime: 60_000,
      meta: { suppressToast: true },
    }),
  )

  if (isSessionPending) return { kind: "loading" }
  if (userId === undefined) {
    // better-auth leaves the session null when its request fails, as when signed out; only a 401
    // means signed out.
    return sessionError && sessionError.status !== 401 ? { kind: "unavailable" } : { kind: "empty" }
  }
  if (query.data !== undefined) {
    const book = pickBookToContinue(query.data.items)
    return book === undefined ? { kind: "empty" } : { kind: "book", book }
  }
  return query.isError ? { kind: "unavailable" } : { kind: "loading" }
}

/** The book's own cover, or with none in the file, its first letter on plain paper. */
function Cover({ book }: { book: EbookListItem }) {
  return (
    <div className="relative flex h-12 w-8 items-end overflow-hidden rounded-[2px_4px_4px_2px] bg-linear-to-b from-[#f4ead6] to-[#d9c6a0] p-1 shadow-[0_1px_1px_rgb(0_0_0/0.06),0_4px_10px_-4px_rgb(0_0_0/0.3)] after:absolute after:inset-0 after:bg-[linear-gradient(90deg,rgb(0_0_0/0.2)_0,rgb(0_0_0/0.05)_4%,rgb(255_255_255/0.22)_7%,rgb(255_255_255/0)_14%)]">
      {book.coverUrl ? (
        <img src={book.coverUrl} alt="" className="absolute inset-0 size-full object-cover" />
      ) : (
        <span className="font-serif text-[13px] leading-none text-[#5b4636]">
          {Array.from(book.title.trim())[0]?.toUpperCase()}
        </span>
      )}
    </div>
  )
}

function BookRow({ book }: { book: EbookListItem }) {
  const progress = i18n.t("options.ebooks.library.progress", [
    Math.round(book.progressFraction * 100),
  ])
  return (
    <Item variant="muted">
      <ItemMedia>
        <Cover book={book} />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="w-full truncate">{book.title}</ItemTitle>
        <ItemDescription className="truncate">
          {[book.author, progress].filter(Boolean).join(" · ")}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <WebsiteLink path={`${LIBRARY_PATH}/${book.id}`}>
          {book.lastReadAt === null
            ? i18n.t("options.ebooks.library.start")
            : i18n.t("options.ebooks.library.continue")}
        </WebsiteLink>
      </ItemActions>
    </Item>
  )
}

function OpenLibraryRow() {
  return (
    <ConfigItem description={i18n.t("options.ebooks.library.openDescription")}>
      <WebsiteLink path={LIBRARY_PATH}>{i18n.t("options.ebooks.library.open")}</WebsiteLink>
    </ConfigItem>
  )
}

function LibraryEmpty() {
  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <IconSvg icon={bookIcon} />
        </EmptyMedia>
        <EmptyTitle>{i18n.t("options.ebooks.library.empty.title")}</EmptyTitle>
        <EmptyDescription>{i18n.t("options.ebooks.library.empty.description")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <WebsiteLink path={EPUB_READER_PATH}>
          {i18n.t("options.ebooks.library.empty.action")}
        </WebsiteLink>
      </EmptyContent>
    </Empty>
  )
}

/**
 * Back into the book being read, or with none, into the reader to upload one. Signed out is the
 * same as an empty library: the reader page takes a book signed out and asks for an account
 * itself.
 */
export function LibrarySection() {
  const state = useLibraryState()

  return (
    <ConfigSection id="ebook-library" title={i18n.t("options.ebooks.library.title")}>
      {state.kind === "loading" && <Skeleton className="h-20 w-full rounded-lg" />}
      {state.kind === "empty" && <LibraryEmpty />}
      {state.kind === "book" && (
        <>
          <BookRow book={state.book} />
          <OpenLibraryRow />
        </>
      )}
      {state.kind === "unavailable" && <OpenLibraryRow />}
    </ConfigSection>
  )
}
