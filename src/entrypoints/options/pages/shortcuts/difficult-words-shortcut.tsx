import { useAtom, useAtomValue } from "jotai"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { getDifficultWordsShortcut } from "@/utils/constants/difficult-words"
import { i18n } from "@/utils/i18n"
import { buildTurnOnLink } from "../advanced/simple-mode/links"
import { useIsDifficultWordsOpen } from "../difficult-words/access"
import { ShortcutConfigItem } from "./shortcut-config-item"

export function DifficultWordsShortcut() {
  const config = useAtomValue(configAtom)
  const [difficultWords, setDifficultWords] = useAtom(configFieldsAtomMap.difficultWords)
  const isOpen = useIsDifficultWordsOpen()
  if (!isOpen) return null

  return (
    <ShortcutConfigItem
      id="difficult-words-shortcut"
      title={i18n.t("options.shortcuts.difficultWords.title")}
      description={i18n.t("options.shortcuts.difficultWords.description")}
      turnOn={buildTurnOnLink(config, "difficultWords")}
      shortcut={getDifficultWordsShortcut(difficultWords)}
      onChange={(shortcut) => {
        void setDifficultWords({ shortcut })
      }}
    />
  )
}
