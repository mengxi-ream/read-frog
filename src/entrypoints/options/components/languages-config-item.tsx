import type { LanguageTag } from "@read-frog/definitions"
import { MultiLanguageCombobox } from "@/components/multi-language-combobox"
import { ConfigItem } from "./config-item"
import { LanguageChips } from "./language-chips"

/** A setting that is a list of languages: picked on the right, listed under the description. */
export function LanguagesConfigItem({
  id,
  title,
  description,
  buttonLabel,
  languages,
  onLanguagesChange,
}: {
  id: string
  title: string
  description: string
  buttonLabel: string
  languages: LanguageTag[]
  onLanguagesChange: (languages: LanguageTag[]) => void
}) {
  return (
    <ConfigItem
      id={id}
      title={title}
      description={
        <>
          {description}
          <LanguageChips
            languages={languages}
            onRemove={(removed) =>
              onLanguagesChange(languages.filter((language) => language !== removed))
            }
          />
        </>
      }
    >
      <MultiLanguageCombobox
        selectedLanguages={languages}
        onLanguagesChange={onLanguagesChange}
        buttonLabel={buttonLabel}
      />
    </ConfigItem>
  )
}
