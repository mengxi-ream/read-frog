import { useMutation } from "@tanstack/react-query"
import { useAtom } from "jotai"
import { manga } from "@/components/icons/animated/defs"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { i18n } from "@/utils/i18n"
import { mangaTabAtom } from "../../atoms/manga"
import { popupHost } from "../../host"
import { TileButton, TileTooltipContent } from "./tile"

/** Manga translation on a manga site's reading page, on or off, as the page's own manga button. */
export function MangaTile() {
  const [state, setState] = useAtom(mangaTabAtom)
  const toggle = useMutation({
    mutationFn: async (next: boolean) => {
      const tab = await popupHost().readTab()
      if (!tab) throw new Error("The popup has no tab")
      return popupHost().setMangaEnabled(tab.id, next)
    },
    onSuccess: (next) => {
      setState(next)
      // What happens next is on the page: the translation, or a dialog to log in.
      popupHost().close()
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
            onClick={() => {
              if (!toggle.isPending) toggle.mutate(!state.enabled)
            }}
          />
        }
      />
      <TileTooltipContent>{state.enabled ? i18n.t("manga.button.on") : name}</TileTooltipContent>
    </Tooltip>
  )
}
