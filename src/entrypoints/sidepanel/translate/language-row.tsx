import { IconArrowsExchange } from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import { LanguageCombobox } from "@/components/language-combobox"
import { Button } from "@/components/ui/base-ui/button"
import {
  detectedLangCodeAtom,
  exchangeLangCodesAtom,
  sourceLangCodeAtom,
  targetLangCodeAtom,
} from "@/entrypoints/translation-hub/atoms"
import { useInputLanguageDetection } from "@/entrypoints/translation-hub/use-input-language-detection"
import { i18n } from "@/utils/i18n"

/** The hub's language pair on one row with no labels, which is all a narrow panel has room for. */
export function LanguageRow() {
  const [sourceLangCode, setSourceLangCode] = useAtom(sourceLangCodeAtom)
  const [targetLangCode, setTargetLangCode] = useAtom(targetLangCodeAtom)
  const exchangeLangCodes = useSetAtom(exchangeLangCodesAtom)
  const detectedLangCode = useAtomValue(detectedLangCodeAtom)
  useInputLanguageDetection()

  return (
    <div className="flex w-full items-center gap-1">
      <LanguageCombobox
        value={sourceLangCode}
        onValueChange={setSourceLangCode}
        detectedLangCode={detectedLangCode}
        className="min-w-0 flex-1"
      />
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0"
        onClick={exchangeLangCodes}
        title={i18n.t("translationHub.exchangeLanguages")}
        aria-label={i18n.t("translationHub.exchangeLanguages")}
      >
        <IconArrowsExchange className="size-4" />
      </Button>
      <LanguageCombobox
        value={targetLangCode}
        onValueChange={(value) => {
          if (value !== "auto") void setTargetLangCode(value)
        }}
        className="min-w-0 flex-1"
      />
    </div>
  )
}
