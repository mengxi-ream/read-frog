/**
 * User Site Rules Editor
 *
 * JSON editor for `config.siteRules.userRules` with live validation and an
 * explicit Save button (same architecture as the custom translation CSS
 * editor: 500ms debounced validation, Save/Saved label, status line).
 */

import type { UserRulesValidationErrorKind, UserRulesValidationResult } from "./validate-user-rules"
import { IconAlertCircleFilled } from "@tabler/icons-react"
import { useAtom } from "jotai"
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/base-ui/alert"
import { Button } from "@/components/ui/base-ui/button"
import { JSONCodeEditor } from "@/components/ui/json-code-editor"
import { useDebouncedValue } from "@/hooks/use-debounced-value"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { i18n } from "@/utils/i18n"
import { cn } from "@/utils/styles/utils"
import { ConfigItem } from "../../../../components/config-item"
import { mergeUserRules } from "./merge-user-rules"
import { validateUserRulesDocument } from "./validate-user-rules"

const MAX_VISIBLE_ISSUES = 5

const VALIDATION_ERROR_MESSAGE_KEYS = {
  syntax: "options.siteRules.userRules.validation.syntaxError",
  notArray: "options.siteRules.userRules.validation.notArray",
  tooLong: "options.siteRules.userRules.validation.tooLong",
  tooMany: "options.siteRules.userRules.validation.tooMany",
  schema: "options.siteRules.userRules.validation.schemaErrors",
  duplicateIds: "options.siteRules.userRules.validation.duplicateIds",
} as const satisfies Record<UserRulesValidationErrorKind, string>

export function UserRulesEditor() {
  const [siteRules, setSiteRules] = useAtom(configFieldsAtomMap.siteRules)
  const externalJson = useMemo(
    () => JSON.stringify(siteRules.userRules, null, 2),
    [siteRules.userRules],
  )
  const [jsonInput, setJsonInput] = useState(externalJson)

  // The rules the text was last in step with: the ones its unsaved edits were
  // made on. When the atom changes externally (config sync, another tab), the
  // text follows only if it has no unsaved edits, so typing is never
  // clobbered. With unsaved edits these rules stay as they are, for the save
  // to tell the user's edits from what changed meanwhile (`mergeUserRules`).
  const baseRulesRef = useRef(siteRules.userRules)
  const syncFromExternal = useEffectEvent(() => {
    const hasUnsavedEdits =
      jsonInput !== externalJson && jsonInput !== JSON.stringify(baseRulesRef.current, null, 2)
    if (hasUnsavedEdits) return
    baseRulesRef.current = siteRules.userRules
    setJsonInput(externalJson)
  })
  useEffect(() => {
    syncFromExternal()
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the dependencies are re-run triggers, not values the effect body reads
  }, [externalJson])

  const debouncedJsonInput = useDebouncedValue(jsonInput, 500)
  const validation = useMemo(
    () => validateUserRulesDocument(debouncedJsonInput),
    [debouncedJsonInput],
  )

  const isValidating = jsonInput !== debouncedJsonInput
  const hasChanges = jsonInput !== externalJson

  const handleSave = () => {
    if (!validation.ok || isValidating || !hasChanges) {
      return
    }

    const userRules = mergeUserRules(baseRulesRef.current, validation.rules, siteRules.userRules)
    baseRulesRef.current = userRules
    // Normalize the editor to the canonical serialization so the editor text
    // matches `externalJson` once the write lands (Save flips to Saved).
    setJsonInput(JSON.stringify(userRules, null, 2))
    void setSiteRules({ ...siteRules, userRules })
  }

  return (
    <ConfigItem
      id="site-rules-user-rules"
      orientation="vertical"
      title={i18n.t("options.siteRules.userRules.title")}
      description={i18n.t("options.siteRules.userRules.description")}
    >
      <div className="flex flex-col gap-3">
        <JSONCodeEditor
          aria-label="site-rules-user-rules-editor"
          value={jsonInput}
          onChange={setJsonInput}
          hasError={!validation.ok}
          className="max-h-[400px] min-h-[200px] overflow-y-auto"
        />
        {!validation.ok && (
          <Alert variant="destructive">
            <IconAlertCircleFilled className="size-4" />
            <AlertTitle>{i18n.t(VALIDATION_ERROR_MESSAGE_KEYS[validation.kind])}</AlertTitle>
            <AlertDescription>
              <ul className="list-inside list-disc text-xs">
                {validation.issues.slice(0, MAX_VISIBLE_ISSUES).map((issue) => (
                  <li key={`${issue.path}-${issue.message}`}>
                    <code className="text-xs">{issue.path}</code>
                    {": "}
                    {issue.message}
                  </li>
                ))}
                {validation.issues.length > MAX_VISIBLE_ISSUES && (
                  <li>
                    {i18n.t("options.siteRules.userRules.validation.moreErrors", [
                      validation.issues.length - MAX_VISIBLE_ISSUES,
                    ])}
                  </li>
                )}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <div className="flex items-center justify-between gap-2">
          <div
            className={cn(
              "text-sm text-success",
              isValidating && "text-muted-foreground",
              !validation.ok && "text-destructive",
            )}
          >
            {getValidationMessage(validation, isValidating, hasChanges)}
          </div>
          <Button onClick={handleSave} disabled={isValidating || !validation.ok || !hasChanges}>
            {hasChanges
              ? i18n.t("options.siteRules.userRules.saveButton")
              : i18n.t("options.siteRules.userRules.savedButton")}
          </Button>
        </div>
      </div>
    </ConfigItem>
  )
}

function getValidationMessage(
  validation: UserRulesValidationResult,
  isValidating: boolean,
  hasChanges: boolean,
) {
  if (isValidating) {
    return i18n.t("options.siteRules.userRules.validation.validating")
  }

  if (!validation.ok) {
    return i18n.t(VALIDATION_ERROR_MESSAGE_KEYS[validation.kind])
  }

  if (!hasChanges) {
    return i18n.t("options.siteRules.userRules.validation.saved")
  }

  return i18n.t("options.siteRules.userRules.validation.valid")
}
