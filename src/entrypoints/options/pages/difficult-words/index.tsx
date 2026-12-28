import { useAtom, useAtomValue } from "jotai"
import { Button } from "@/components/ui/base-ui/button"
import { openLogIn } from "@/components/user-account-menu/shared"
import { configAtom, configFieldsAtomMap } from "@/utils/atoms/config"
import {
  getSelectionToolbarActions,
  resolveDifficultWordLookupAction,
} from "@/utils/custom-actions"
import { useDifficultWordsSignedIn } from "@/utils/difficult-words/tab-state"
import { i18n } from "@/utils/i18n"
import { ActionSelect } from "../../components/action-select"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { PageLayout } from "../../components/page-layout"
import { DifficultWordsPreview } from "./difficult-words-preview"
import { LevelsSection } from "./levels-section"

export function DifficultWordsPage() {
  return (
    <PageLayout
      title={i18n.t("options.difficultWords.title")}
      description={i18n.t("options.difficultWords.pageDescription")}
      innerClassName="flex flex-col gap-10"
    >
      <DifficultWordsPreview />
      <SignInNotice />
      <ConfigSection title={i18n.t("options.difficultWords.usage.title")}>
        <LookupActionItem />
      </ConfigSection>
      <LevelsSection />
    </PageLayout>
  )
}

function SignInNotice() {
  const { data: signedIn } = useDifficultWordsSignedIn(true)
  if (signedIn !== false) return null

  return (
    <div className="flex flex-col items-start gap-2.5 rounded-xl border border-border bg-muted/40 p-4">
      <p className="text-sm text-muted-foreground">{i18n.t("difficultWords.signInRequired")}</p>
      <Button variant="outline" size="sm" onClick={openLogIn}>
        {i18n.t("account.login")}
      </Button>
    </div>
  )
}

function LookupActionItem() {
  const config = useAtomValue(configAtom)
  const [, setDifficultWords] = useAtom(configFieldsAtomMap.difficultWords)
  const selectedAction = resolveDifficultWordLookupAction(config)
  // Every enabled action, plus the one in effect even when it is off.
  const choices = getSelectionToolbarActions(config.selectionToolbar).filter(
    (action) => action.enabled !== false || action.id === selectedAction.id,
  )
  const title = i18n.t("options.difficultWords.lookupAction.title")

  return (
    <ConfigItem
      id="difficult-words-lookup-action"
      title={title}
      description={i18n.t("options.difficultWords.lookupAction.description")}
    >
      <ActionSelect
        actions={choices}
        selected={selectedAction}
        label={title}
        onSelect={(lookupActionId) => void setDifficultWords({ lookupActionId })}
      />
    </ConfigItem>
  )
}
