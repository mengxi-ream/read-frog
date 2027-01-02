import { useAtom, useAtomValue } from "jotai"
import { useMangaAccess } from "@/hooks/use-manga-access"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { getOriginalShortcut } from "@/utils/constants/manga"
import { isFeatureOn } from "@/utils/features"
import { i18n } from "@/utils/i18n"
import { buildTurnOnLink } from "../advanced/simple-mode/links"
import { ORIGINAL_SHORTCUT_ID } from "./shortcut-bindings"
import { ShortcutConfigItem } from "./shortcut-config-item"

/** The key for the originals of manga pages and pictures, where the account may translate those. */
export function OriginalShortcut() {
  const config = useAtomValue(configAtom)
  const [manga, setManga] = useAtom(configFieldsAtomMap.manga)
  const { allowed } = useMangaAccess()
  if (!allowed) return null

  return (
    <ShortcutConfigItem
      id={ORIGINAL_SHORTCUT_ID}
      title={i18n.t("options.shortcuts.original.title")}
      description={i18n.t("options.shortcuts.original.description")}
      // Either of the two is enough for the key to have a use.
      turnOn={
        isFeatureOn(config, "imageTranslation") ? undefined : buildTurnOnLink(config, "manga")
      }
      shortcut={getOriginalShortcut(manga)}
      onChange={(originalShortcut) => {
        void setManga({ originalShortcut })
      }}
    />
  )
}
