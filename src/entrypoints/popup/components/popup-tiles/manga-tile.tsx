import { useMutation } from "@tanstack/react-query"
import { useAtom } from "jotai"
import { manga } from "@/components/icons/animated/defs"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { i18n } from "@/utils/i18n"
import { mangaTabAtom } from "../../atoms/manga"
import { popupHost } from "../../host"
import { TileButton, TileTooltipContent } from "./tile"

/**
 * Manga translation on a manga site's reading page, on or off, as the page's own manga button; and
 * on one that only looks like it, where the page asks first.
 */
export function MangaTile() {
  const [state, setState] = useAtom(mangaTabAtom)
  const toggle = useMutation({
    mutationFn: async ({ enabled }: { enabled: boolean; byKeyboard: boolean }) => {
      const tab = await popupHost().readTab()
      if (!tab) throw new Error("The popup has no tab")
      return popupHost().setMangaEnabled(tab.id, enabled)
    },
    onSuccess: (next, { byKeyboard }) => {
      setState(next)
      // What happens next is on the page: the translation, the question, or a dialog to log in.
      // After a click the page has the keyboard too, as after one on its own manga button: with
      // the focus on what opened it, Space would open the popup again instead of reading on.
      popupHost().close({ returnFocus: byKeyboard })
    },
    meta: { suppressToast: true },
  })
  const name = i18n.t("manga.button.translate")
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <TileButton
            icon={manga}
            label={name}
            variant={state.enabled ? "outline-accent" : "outline"}
            aria-pressed={state.enabled}
            onClick={(event) => {
              if (toggle.isPending) return
              // A click made with Enter or Space has no count.
              toggle.mutate({ enabled: !state.enabled, byKeyboard: event.detail === 0 })
            }}
          />
        }
      />
      <TileTooltipContent>{state.enabled ? i18n.t("manga.button.on") : name}</TileTooltipContent>
    </Tooltip>
  )
}
