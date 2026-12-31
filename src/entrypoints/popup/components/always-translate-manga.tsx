import { useAtomValue, useSetAtom } from "jotai"
import { Switch } from "@/components/ui/base-ui/switch"
import { i18n } from "@/utils/i18n"
import { isMangaPageAtom, mangaTabAtom, setMangaStartsByItselfAtom } from "../atoms/manga"

/** Whether this site's manga is translated as it opens; on a manga page only. */
export function AlwaysTranslateManga() {
  const isMangaPage = useAtomValue(isMangaPageAtom)
  const { startsByItself } = useAtomValue(mangaTabAtom)
  const setStartsByItself = useSetAtom(setMangaStartsByItselfAtom)
  if (!isMangaPage) return null

  return (
    <label className="flex items-center justify-between gap-2">
      <span className="text-[13px] font-medium">{i18n.t("popup.alwaysTranslateManga")}</span>
      <Switch
        checked={startsByItself}
        onCheckedChange={(checked) => void setStartsByItself(checked).catch(() => {})}
      />
    </label>
  )
}
