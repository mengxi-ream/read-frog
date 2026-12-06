import type { InputTranslationHotkey as Hotkey } from "@/utils/constants/input-translation"
import { IconKeyboard, IconSpace } from "@tabler/icons-react"
import { useAtom, useAtomValue } from "jotai"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { ConfigItem } from "../../components/config-item"
import { SELECT_CONTENT_PROPS } from "../../components/select-content-props"
import { buildTurnOnLink } from "../advanced/simple-mode/links"
import { ShortcutConfigItem } from "./shortcut-config-item"
import { ShortcutTitle } from "./shortcut-title"

/**
 * Picked from a list, as hover translation's hotkey is: three quick spaces, or a recorded
 * combination in a row under this one. How far apart the spaces may be is set on the Input
 * Translation page, next to the languages; this page only sets keys.
 */
export function InputTranslationHotkey() {
  const config = useAtomValue(configAtom)
  const [inputTranslation, setInputTranslation] = useAtom(configFieldsAtomMap.inputTranslation)
  const { hotkey, shortcut } = inputTranslation

  return (
    <>
      <ConfigItem
        id="input-translation-hotkey"
        title={
          <ShortcutTitle
            title={i18n.t("options.shortcuts.inputTranslation.title")}
            turnOn={buildTurnOnLink(config, "inputTranslation")}
          />
        }
        description={i18n.t("options.shortcuts.inputTranslation.description")}
      >
        <Select
          value={hotkey}
          onValueChange={(value: Hotkey | null) => {
            if (!value) return
            void setInputTranslation({ hotkey: value })
          }}
        >
          <SelectTrigger className="w-44">
            <SelectValue render={<span />}>
              <HotkeyOption hotkey={hotkey} />
            </SelectValue>
          </SelectTrigger>
          <SelectContent {...SELECT_CONTENT_PROPS}>
            <SelectGroup>
              <SelectItem value="tripleSpace">
                <HotkeyOption hotkey="tripleSpace" />
              </SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectItem value="custom">
                <HotkeyOption hotkey="custom" />
              </SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </ConfigItem>
      {hotkey === "custom" && (
        <ShortcutConfigItem
          id="input-translation-shortcut"
          description={i18n.t("options.shortcuts.inputTranslation.customDescription")}
          shortcut={shortcut}
          onChange={(nextShortcut) => {
            void setInputTranslation({ shortcut: nextShortcut })
          }}
        />
      )}
    </>
  )
}

// Drawn a size down and thinner, as hover translation's hotkey icons are.
const ICON_PROPS = { className: "size-3.5", stroke: 1.75 }

function HotkeyOption({ hotkey }: { hotkey: Hotkey }) {
  return (
    <>
      <span
        aria-hidden
        className="inline-flex w-4 shrink-0 items-center justify-center text-muted-foreground"
      >
        {hotkey === "custom" ? <IconKeyboard {...ICON_PROPS} /> : <IconSpace {...ICON_PROPS} />}
      </span>
      <span className="truncate">
        {hotkey === "custom"
          ? i18n.t("hotkey.custom")
          : i18n.t("options.shortcuts.inputTranslation.tripleSpace")}
      </span>
    </>
  )
}
