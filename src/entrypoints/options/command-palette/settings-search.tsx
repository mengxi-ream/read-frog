import type { SearchItem } from "./search-items"
import { useAtom, useAtomValue } from "jotai"
import { useEffect, useMemo, useRef, useState } from "react"
import { useLocation, useNavigate } from "react-router"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/base-ui/command"
import { useMangaAccess } from "@/hooks/use-manga-access"
import { configAtom } from "@/utils/atoms/config"
import { getBetaFeatureById, isBetaFeatureAvailable } from "@/utils/beta-features"
import { hasGoogleDriveSyncSetting } from "@/utils/google-drive/auth"
import { i18n } from "@/utils/i18n"
import { hasPdfViewerButton } from "@/utils/pdf-reader-handoff/viewer-button"
import { hasSidePanel, isPhoneOrTabletBrowser } from "@/utils/side-panel"
import { hasPage } from "../app-sidebar/nav-items"
import { buildTurnOnLink } from "../pages/advanced/simple-mode/links"
import { commandPaletteOpenAtom } from "./atoms"
import { SEARCH_ITEMS } from "./search-items"
import { scoreSearchItem } from "./search-match"
import {
  buildSectionSearch,
  getSectionIdFromSearch,
  scrollToSectionWhenReady,
} from "./section-scroll"

function tSearchKey(key: string) {
  return i18n.t(key as never)
}

export function SettingsSearch() {
  const [open, setOpen] = useAtom(commandPaletteOpenAtom)
  const navigate = useNavigate()
  const { pathname, search, key: locationKey } = useLocation()
  const lastHandledLocationRef = useRef<string | null>(null)
  const config = useAtomValue(configAtom)
  const { allowed: mangaAllowed } = useMangaAccess()

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((prev) => !prev)
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [setOpen])

  const groupedItems = useMemo(() => {
    const groups = new Map<(typeof SEARCH_ITEMS)[number]["pageKey"], typeof SEARCH_ITEMS>()
    for (const item of SEARCH_ITEMS) {
      if (!hasPage(item.route)) continue
      if (item.gate === "sidePanel" && !hasSidePanel()) continue
      if (item.betaFeatureId) {
        const betaFeature = getBetaFeatureById(item.betaFeatureId)
        if (!betaFeature || !isBetaFeatureAvailable(betaFeature)) continue
      }
      if (item.gate === "pdfViewerButton" && !hasPdfViewerButton()) continue
      if (item.gate === "manga" && !mangaAllowed) continue
      if (item.gate === "pictureButtons" && (!mangaAllowed || isPhoneOrTabletBrowser())) continue
      if (item.gate === "phone" && !isPhoneOrTabletBrowser()) continue
      if (item.gate === "computer" && isPhoneOrTabletBrowser()) continue
      if (item.gate === "googleDrive" && !hasGoogleDriveSyncSetting()) continue
      const existing = groups.get(item.pageKey)
      if (existing) {
        existing.push(item)
      } else {
        groups.set(item.pageKey, [item])
      }
    }
    return groups
  }, [mangaAllowed])

  useEffect(() => {
    const sectionId = getSectionIdFromSearch(search)
    if (!sectionId) {
      return
    }

    const marker = `${locationKey}:${search}`
    if (lastHandledLocationRef.current === marker) {
      return
    }
    lastHandledLocationRef.current = marker

    void scrollToSectionWhenReady(sectionId)
  }, [locationKey, search])

  function handleSelect(item: SearchItem) {
    setOpen(false)

    const turnOnLink = buildTurnOnLink(config, item.feature)
    if (turnOnLink !== undefined) {
      void navigate(turnOnLink)
      return
    }

    if (item.sectionId === undefined) {
      if (pathname !== item.route) void navigate(item.route)
      return
    }

    const targetSearch = buildSectionSearch(item.sectionId)
    if (pathname === item.route && search === targetSearch) {
      void scrollToSectionWhenReady(item.sectionId)
      return
    }

    void navigate({
      pathname: item.route,
      search: targetSearch,
    })
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title={i18n.t("options.commandPalette.placeholder")}
      description={i18n.t("options.commandPalette.placeholder")}
    >
      <SearchResults groups={groupedItems} onSelect={handleSelect} />
    </CommandDialog>
  )
}

/**
 * Sorts the matches itself: cmdk 1.1.1 looks a group up by its id where it wrote the group's
 * value, so it never moves a group, and its ties keep the order of the last keystroke's sort.
 * Mounted only while the dialog is open, so it opens again with nothing typed.
 */
function SearchResults({
  groups,
  onSelect,
}: {
  groups: Map<string, SearchItem[]>
  onSelect: (item: SearchItem) => void
}) {
  const [query, setQuery] = useState("")
  const rankedGroups = useMemo(() => rankGroups(groups, query), [groups, query])
  const listRef = useRef<HTMLDivElement>(null)

  // cmdk selects the best match, but first scrolls to the setting selected before, which the new
  // order may have put far down the list. Back to the top once it is done, where the best match is.
  useEffect(() => {
    const frame = requestAnimationFrame(() => listRef.current?.scrollTo({ top: 0 }))
    return () => cancelAnimationFrame(frame)
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- query is a re-run trigger, not a value the effect body reads
  }, [query])

  return (
    <Command shouldFilter={false}>
      <CommandInput
        placeholder={i18n.t("options.commandPalette.placeholder")}
        onValueChange={setQuery}
      />
      <CommandList ref={listRef}>
        <CommandEmpty>{i18n.t("options.commandPalette.noResults")}</CommandEmpty>
        {rankedGroups.map(([pageKey, items]) => (
          <CommandGroup key={pageKey} heading={tSearchKey(pageKey)}>
            {items.map((item) => (
              <CommandItem
                key={item.sectionId ?? item.route}
                value={item.sectionId ?? item.route}
                onSelect={() => onSelect(item)}
              >
                <span>{tSearchKey(item.titleKey)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  )
}

/** With nothing typed, every setting as listed; otherwise the matches, best first, by page. */
function rankGroups(groups: Map<string, SearchItem[]>, query: string) {
  const entries = Array.from(groups.entries())
  if (query.trim() === "") return entries
  return entries
    .map(([pageKey, items]) => {
      const matches = items
        .map((item) => ({ item, score: scoreSearchItem(item, query) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
      return { pageKey, matches, best: matches[0]?.score ?? 0 }
    })
    .filter(({ best }) => best > 0)
    .sort((a, b) => b.best - a.best)
    .map(({ pageKey, matches }) => [pageKey, matches.map(({ item }) => item)] as const)
}
