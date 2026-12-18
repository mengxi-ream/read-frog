import { useAtom, useAtomValue } from "jotai"
import { useEffect, useMemo, useRef } from "react"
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
import { configAtom } from "@/utils/atoms/config"
import {
  getAvailableBetaFeatures,
  getBetaFeatureById,
  isBetaFeatureAvailable,
} from "@/utils/beta-features"
import { i18n } from "@/utils/i18n"
import { hasPdfViewerButton } from "@/utils/pdf-reader-handoff/viewer-button"
import { canPageOpenSidePanel, hasSidePanel } from "@/utils/side-panel"
import { buildTurnOnLink } from "../pages/advanced/simple-mode/links"
import { useIsDifficultWordsOpen } from "../pages/difficult-words/access"
import { commandPaletteOpenAtom } from "./atoms"
import { SEARCH_ITEMS } from "./search-items"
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

  const isDifficultWordsOpen = useIsDifficultWordsOpen()

  const groupedItems = useMemo(() => {
    const hasAvailableBetaFeatures = getAvailableBetaFeatures().length > 0
    const groups = new Map<(typeof SEARCH_ITEMS)[number]["pageKey"], typeof SEARCH_ITEMS>()
    for (const item of SEARCH_ITEMS) {
      if (item.gate === "difficultWords" && !isDifficultWordsOpen) continue
      if (item.gate === "sidePanel" && !hasSidePanel()) continue
      if (item.gate === "frogPanel" && !canPageOpenSidePanel()) continue
      if (item.gate === "betaFeatures" && !hasAvailableBetaFeatures) continue
      if (item.betaFeatureId) {
        const betaFeature = getBetaFeatureById(item.betaFeatureId)
        if (!betaFeature || !isBetaFeatureAvailable(betaFeature)) continue
      }
      if (item.gate === "pdfViewerButton" && !hasPdfViewerButton()) continue
      const existing = groups.get(item.pageKey)
      if (existing) {
        existing.push(item)
      } else {
        groups.set(item.pageKey, [item])
      }
    }
    return groups
  }, [isDifficultWordsOpen])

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

  function handleSelect(item: (typeof SEARCH_ITEMS)[number]) {
    setOpen(false)

    const turnOnLink = buildTurnOnLink(config, item.feature)
    if (turnOnLink !== undefined) {
      void navigate(turnOnLink)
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
      <Command>
        <CommandInput placeholder={i18n.t("options.commandPalette.placeholder")} />
        <CommandList>
          <CommandEmpty>{i18n.t("options.commandPalette.noResults")}</CommandEmpty>
          {Array.from(groupedItems.entries(), ([pageKey, items]) => (
            <CommandGroup key={pageKey} heading={tSearchKey(pageKey)}>
              {items.map((item) => (
                <CommandItem
                  key={item.sectionId}
                  value={buildSearchValue(item)}
                  onSelect={() => handleSelect(item)}
                >
                  <span>{tSearchKey(item.titleKey)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

function buildSearchValue(item: (typeof SEARCH_ITEMS)[number]): string {
  const parts = [tSearchKey(item.titleKey)]
  if (item.descriptionKey) {
    parts.push(tSearchKey(item.descriptionKey))
  }
  return parts.join(" ")
}
