import type { MangaTabState } from "@/utils/manga/protocol"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { manga } from "@/components/icons/animated/defs"
import { Tooltip, TooltipTrigger } from "@/components/ui/base-ui/tooltip"
import { i18n } from "@/utils/i18n"
import { popupHost } from "../../host"
import { TileButton, TileTooltipContent } from "./tile"

const UNAVAILABLE: MangaTabState = { available: false, enabled: false, inPage: false }

function useActiveTabId() {
  const [tabId, setTabId] = useState<number | null>(null)
  useEffect(() => {
    void popupHost()
      .readTab()
      .then((tab) => setTabId(tab?.id ?? null))
  }, [])
  return tabId
}

/** Manga translation on the active tab, as the page says. */
export function useMangaTab(beta: boolean) {
  const queryClient = useQueryClient()
  const tabId = useActiveTabId()
  const key = ["mangaTabState", tabId] as const
  const { data: state = UNAVAILABLE } = useQuery({
    queryKey: key,
    queryFn: () => popupHost().getMangaTabState(tabId!),
    enabled: beta && tabId !== null,
    retry: false,
    meta: { suppressToast: true },
  })
  const toggle = useMutation({
    mutationFn: (next: boolean) => popupHost().setMangaEnabled(tabId!, next),
    onSuccess: (next) => {
      queryClient.setQueryData(key, next)
      // What happens next is on the page: the translation, or a dialog to log in.
      popupHost().close()
    },
    meta: { suppressToast: true },
  })
  return { state, toggle }
}

/**
 * The way to manga translation when the floating button, and the manga button above it, are off
 * on a manga site's reading page.
 */
export function MangaTile({ tab }: { tab: ReturnType<typeof useMangaTab> }) {
  const { state, toggle } = tab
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
      <TileTooltipContent>
        {state.enabled ? i18n.t("manga.button.on") : i18n.t("manga.button.translate")}
      </TileTooltipContent>
    </Tooltip>
  )
}
