import type { LanguageTag } from "@read-frog/definitions"
import type { MouseEvent, ReactNode } from "react"
import type { ReadAloudLanguage, ReadAloudOrigin } from "@/utils/read-aloud/language"
import { IconCheck, IconLoader2, IconSearch } from "@tabler/icons-react"
import { useEffect, useState } from "react"
import { AutoBadge } from "@/components/language-combobox"
import { Separator } from "@/components/ui/base-ui/separator"
import { i18n } from "@/utils/i18n"
import { getLanguageName } from "@/utils/language-labels"
import { cn } from "@/utils/styles/utils"
import { useReadAloudSuggestions } from "./use-read-aloud-suggestions"

/** What `resolve` answers, or undefined while it works it out. */
export function useResolvedLanguage(
  resolve: () => Promise<ReadAloudLanguage>,
): ReadAloudLanguage | undefined {
  const [resolved, setResolved] = useState<{
    for: () => Promise<ReadAloudLanguage>
    value: ReadAloudLanguage
  } | null>(null)

  useEffect(() => {
    let current = true
    void resolve().then((value) => {
      if (current) setResolved({ for: resolve, value })
    })
    return () => {
      current = false
    }
  }, [resolve])

  return resolved?.for === resolve ? resolved.value : undefined
}

/** Auto, and the language it reads in: the default voice when it found none. */
export function AutoLanguageLabel({ auto }: { auto: ReadAloudLanguage | undefined }) {
  if (!auto) {
    return <IconLoader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
  }
  if (!auto.language) {
    return (
      <>
        <span className="truncate">{i18n.t("speak.auto")}</span>{" "}
        <span className="truncate text-muted-foreground">{i18n.t("speak.fallbackVoice")}</span>
      </>
    )
  }
  return (
    <>
      {/* The space keeps the row's name two words; the row's flex layout hides it. */}
      <span className="truncate">{getLanguageName(auto.language)}</span> <AutoBadge />
    </>
  )
}

/**
 * For the panel a "Read aloud in" menu is in: a press anywhere on it leaves
 * focus and the page's selection where they are. Otherwise a press on the
 * panel's text or padding clears the selection, and a press in a menu opened
 * by hovering in a selection popover moves focus out of that popover, which
 * closes it.
 */
export function keepFocusOnPress(event: MouseEvent) {
  event.preventDefault()
}

interface ReadAloudLanguageMenuProps {
  /** What the menu's speaker reads: Auto's row and the suggestions are for it. */
  text: string
  resolveAuto: () => Promise<ReadAloudLanguage>
  picked: LanguageTag | null
  origin: ReadAloudOrigin
  /** Null picks Auto. */
  onPick: (language: LanguageTag | null) => void
  onMore: () => void
}

// The rows of a "Read aloud in" menu, styled as the selection toolbar's "more"
// menu: Auto, up to three likely languages, and the full list.
export function ReadAloudLanguageMenu({
  text,
  resolveAuto,
  picked,
  origin,
  onPick,
  onMore,
}: ReadAloudLanguageMenuProps) {
  const auto = useResolvedLanguage(resolveAuto)
  const suggestions = useReadAloudSuggestions(text, auto?.language, picked, origin)

  return (
    <>
      <div className="px-2 py-1 text-xs text-muted-foreground">{i18n.t("speak.readAloudIn")}</div>
      <MenuRow checked={picked === null} onClick={() => onPick(null)}>
        <AutoLanguageLabel auto={auto} />
      </MenuRow>
      {suggestions?.map((language) => (
        <MenuRow key={language} checked={picked === language} onClick={() => onPick(language)}>
          <span className="truncate">{getLanguageName(language)}</span>
        </MenuRow>
      ))}
      {/* Edge to edge: the component's own horizontal width wins over a bare `w-auto`. */}
      <Separator className="-mx-1 my-1 data-[orientation=horizontal]:w-auto" />
      <MenuRow className="text-muted-foreground hover:text-foreground" onClick={onMore}>
        <IconSearch className="size-4 shrink-0" />
        <span className="truncate">{i18n.t("speak.moreLanguages")}</span>
      </MenuRow>
    </>
  )
}

function MenuRow({
  checked,
  className,
  onClick,
  children,
}: {
  /** Set on the language rows: whether the row's language is the one chosen. */
  checked?: boolean
  className?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={checked}
      className={cn(
        "flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left hover:bg-secondary",
        className,
      )}
      onClick={onClick}
    >
      {children}
      {checked && <IconCheck className="ml-auto size-4 shrink-0" />}
    </button>
  )
}
