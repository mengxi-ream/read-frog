import { useAtom } from "jotai"
import { useState } from "react"
import { Input } from "@/components/ui/base-ui/input"
import { Kbd, KbdGroup } from "@/components/ui/base-ui/kbd"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { formatHotkeyParts } from "@/utils/os"
import { isShortcutEmpty } from "@/utils/shortcut"
import { ConfigItem } from "../../../components/config-item"
import { ConfigSection } from "../../../components/config-section"
import { ShortcutLink } from "../../../components/shortcut-link"

const MIN_THRESHOLD = 100
const MAX_THRESHOLD = 1000

/**
 * What runs input translation. The keys are picked on the Shortcuts page, which the row links
 * to; for three quick spaces, how close together they count as a trigger is set here. Whether
 * the feature runs at all is simple mode's switch.
 */
export function TriggerSection() {
  const [inputTranslation, setInputTranslation] = useAtom(configFieldsAtomMap.inputTranslation)

  return (
    <ConfigSection
      id="input-translation-trigger"
      title={i18n.t("options.inputTranslation.trigger.title")}
    >
      {inputTranslation.hotkey === "custom" ? (
        <ConfigItem
          id="input-translation-custom-shortcut"
          title={i18n.t("options.inputTranslation.trigger.shortcut.title")}
          description={
            <>
              {i18n.t("options.inputTranslation.trigger.shortcut.description")}
              <ShortcutLink sectionId="input-translation-hotkey" />
            </>
          }
        >
          {isShortcutEmpty(inputTranslation.shortcut) ? undefined : (
            <KbdGroup>
              {formatHotkeyParts(inputTranslation.shortcut).map((part) => (
                <Kbd key={part}>{part}</Kbd>
              ))}
            </KbdGroup>
          )}
        </ConfigItem>
      ) : (
        <ConfigItem
          id="input-translation-threshold"
          title={i18n.t("options.inputTranslation.trigger.threshold.title")}
          description={
            // What the presses are, then how far apart they may be: on two lines, so neither
            // sentence has to be joined to the other in every language.
            <>
              <span className="block">
                {i18n.t("options.inputTranslation.trigger.description")}
              </span>
              <span className="block">
                {i18n.t("options.inputTranslation.trigger.threshold.description")}
              </span>
              <ShortcutLink sectionId="input-translation-hotkey" />
            </>
          }
        >
          <ThresholdInput
            value={inputTranslation.timeThreshold}
            onValue={(timeThreshold) => {
              void setInputTranslation({ ...inputTranslation, timeThreshold })
            }}
          />
        </ConfigItem>
      )}
    </ConfigSection>
  )
}

/**
 * Typing a new number means passing through half-written ones — "10" on the way to "100" — so
 * the draft lives here and only reaches the config once it is in range. Leaving the field with
 * something unusable in it says so and puts the last good value back.
 */
function ThresholdInput({ value, onValue }: { value: number; onValue: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  const [prevValue, setPrevValue] = useState(value)

  // Reset the draft when the config value changes from somewhere else
  if (prevValue !== value) {
    setPrevValue(value)
    setDraft(String(value))
  }

  return (
    <Input
      className="w-24 shrink-0"
      type="number"
      min={MIN_THRESHOLD}
      max={MAX_THRESHOLD}
      step={50}
      value={draft}
      onChange={(e) => {
        const rawValue = e.target.value
        setDraft(rawValue)
        const nextValue = Number(rawValue)
        if (rawValue !== "" && nextValue >= MIN_THRESHOLD && nextValue <= MAX_THRESHOLD) {
          onValue(nextValue)
        }
      }}
      onBlur={() => {
        const nextValue = Number(draft)
        if (draft !== "" && nextValue >= MIN_THRESHOLD && nextValue <= MAX_THRESHOLD) {
          // Drops the leading zeros a typed number can carry: 0300 → 300
          setDraft(String(nextValue))
          return
        }
        toastManager.add({
          type: "error",
          title: i18n.t("options.inputTranslation.trigger.threshold.error", [
            MIN_THRESHOLD,
            MAX_THRESHOLD,
          ]),
        })
        setDraft(String(value))
      }}
    />
  )
}
