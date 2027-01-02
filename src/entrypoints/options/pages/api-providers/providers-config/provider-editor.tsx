import type { APIProviderConfig, BuiltInAiProviderId } from "@read-frog/providers"
import type { AutosaveController } from "@/components/form/autosave-controller"
import type { FeatureKey } from "@/utils/constants/feature-providers"
import type { HostedAiUpgradePlan } from "@/utils/hosted-ai/types"
import { findHostedAiModel, isLLMProvider } from "@read-frog/providers"
import { IconChevronRight } from "@tabler/icons-react"
import { useSelector } from "@tanstack/react-store"
import { useAtomValue, useSetAtom } from "jotai"
import { createContext, use, useId, useState } from "react"
import { UpgradePlanBadge } from "@/components/badges/upgrade-plan-badge"
import { useAutosave } from "@/components/form/use-autosave"
import { ModelIcon } from "@/components/llm-providers/model-icon"
import { useBuiltInAiModels } from "@/components/llm-providers/use-built-in-ai-models"
import ProviderIcon from "@/components/provider-icon"
import { useTheme } from "@/components/providers/theme-provider"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/base-ui/alert-dialog"
import { Button } from "@/components/ui/base-ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/base-ui/collapsible"
import { Switch } from "@/components/ui/base-ui/switch"
import { configAtom, configFieldsAtomMap, writeConfigAtom } from "@/utils/atoms/config"
import { configSyncLockedAtom, isLockedAction } from "@/utils/config-sync/locked"
import {
  buildFeatureProviderPatch,
  FEATURE_PROVIDER_DEFS,
  getAvailableFeatureKeys,
  getFeatureLabelI18nKey,
} from "@/utils/constants/feature-providers"
import { API_PROVIDER_ITEMS } from "@/utils/constants/providers"
import { getSelectionToolbarActions, patchSelectionToolbarAction } from "@/utils/custom-actions"
import { i18n } from "@/utils/i18n"
import {
  BUILT_IN_AI_PROVIDER_LOGO,
  getBuiltInAiModelId,
  getBuiltInAiProviderName,
} from "@/utils/providers/provider-registry"
import { providerSupportsTranslationOnlyMode } from "@/utils/providers/translation-only-gate"
import { cn } from "@/utils/styles/utils"
import { APIKeyField } from "./provider-config-form/api-key-field"
import { ChatImagesField } from "./provider-config-form/chat-images-field"
import { AdvancedOptionsSection } from "./provider-config-form/components/advanced-options-section"
import { ConfigHeader as ProviderConfigHeader } from "./provider-config-form/config-header"
import { formOpts, useAppForm } from "./provider-config-form/form"
import { ProviderHeadersField } from "./provider-config-form/provider-headers-field"
import { ProviderOptionsField } from "./provider-config-form/provider-options-field"
import { ProviderSpecificSettingsField } from "./provider-config-form/provider-specific-settings-field"
import { ProviderURLField } from "./provider-config-form/provider-url-field"
import { ReasoningField } from "./provider-config-form/reasoning-field"
import { TemperatureField } from "./provider-config-form/temperature-field"
import { TranslateModelSelector } from "./provider-config-form/translate-model-selector"

interface ProviderIdentity {
  id: string
  logo: string
  name: string
  /**
   * Set for a Built-in AI model, which shows its vendor's logo with the frog
   * on it; null when its vendor is unknown. Undefined for the user's own.
   */
  vendor?: string | null
}

interface ProviderEditorContextValue {
  state: {
    identity: ProviderIdentity
    assignmentTarget: {
      providerId: string
      providerType?: APIProviderConfig["provider"]
    }
  }
  actions: {
    assignFeature: (featureKey: FeatureKey) => Promise<void>
    assignLanguageDetection: () => Promise<void>
    assignCustomAction: (actionId: string) => Promise<void>
    duplicate?: () => Promise<void>
    delete?: () => Promise<void>
  }
}

const ProviderEditorContext = createContext<ProviderEditorContextValue | null>(null)

export function useProviderEditor() {
  const context = use(ProviderEditorContext)
  if (!context) {
    throw new Error("ProviderEditor components must be rendered inside a ProviderEditor Provider")
  }
  return context
}

function useRequiredProviderCommand(command: "duplicate" | "delete") {
  const action = useProviderEditor().actions[command]
  if (!action) {
    throw new Error(`ProviderEditor.${command} is unavailable in this composition`)
  }
  return action
}

function useProviderEditorValue({
  identity,
  providerType,
  duplicate,
  delete: deleteProvider,
}: {
  identity: ProviderIdentity
  providerType?: APIProviderConfig["provider"]
  duplicate?: () => Promise<void>
  delete?: () => Promise<void>
}): ProviderEditorContextValue {
  const config = useAtomValue(configAtom)
  const setConfig = useSetAtom(writeConfigAtom)
  const providerId = identity.id

  const getEnabledProvidersConfig = () => {
    const provider = config.providersConfig.find((item) => item.id === providerId)
    if (!provider || provider.enabled) {
      return undefined
    }

    return config.providersConfig.map((item) =>
      item.id === providerId ? { ...item, enabled: true } : item,
    )
  }

  const getAssignmentProvidersPatch = () => {
    const providersConfig = getEnabledProvidersConfig()
    return providersConfig ? { providersConfig } : {}
  }

  return {
    state: {
      identity,
      assignmentTarget: {
        providerId,
        ...(providerType ? { providerType } : {}),
      },
    },
    actions: {
      assignFeature: async (featureKey) => {
        await setConfig({
          ...buildFeatureProviderPatch({ [featureKey]: providerId }),
          ...getAssignmentProvidersPatch(),
        })
      },
      assignLanguageDetection: async () => {
        await setConfig({
          languageDetection: {
            mode: "llm",
            providerId,
          },
          ...getAssignmentProvidersPatch(),
        })
      },
      assignCustomAction: async (actionId) => {
        await setConfig({
          selectionToolbar: patchSelectionToolbarAction(config.selectionToolbar, actionId, {
            providerId,
          }),
          ...getAssignmentProvidersPatch(),
        })
      },
      ...(duplicate ? { duplicate } : {}),
      ...(deleteProvider ? { delete: deleteProvider } : {}),
    },
  }
}

function BuiltInProvider({
  providerId,
  children,
}: {
  providerId: BuiltInAiProviderId
  children: React.ReactNode
}) {
  const { models } = useBuiltInAiModels()
  const modelId = getBuiltInAiModelId(providerId)
  const value = useProviderEditorValue({
    identity: {
      id: providerId,
      logo: BUILT_IN_AI_PROVIDER_LOGO,
      name: getBuiltInAiProviderName(providerId, models),
      vendor: (modelId === null ? undefined : findHostedAiModel(models, modelId))?.vendor ?? null,
    },
  })

  return <ProviderEditorContext value={value}>{children}</ProviderEditorContext>
}

export function useProviderForm(
  providerConfig: APIProviderConfig,
  save: (providerConfig: APIProviderConfig, changes: Partial<APIProviderConfig>) => Promise<void>,
) {
  const form = useAppForm({
    ...formOpts,
    defaultValues: providerConfig,
    onSubmitMeta: { revision: 0 },
    onSubmit: async ({ value, meta }) => {
      await autosave.commit(value, meta.revision)
    },
  })
  const autosave: AutosaveController<APIProviderConfig> = useAutosave({
    initialValue: providerConfig,
    getDraft: () => form.state.values,
    setField: (key, value) =>
      form.setFieldValue(key, value as never, { dontUpdateMeta: true, dontRunListeners: true }),
    reset: (value) => form.reset(value),
    submit: (revision) => form.handleSubmit({ revision }),
    persist: save,
  })
  return { form, autosave }
}

type ProviderForm = ReturnType<typeof useProviderForm>["form"]

const ApiProviderFormContext = createContext<ProviderForm | null>(null)

function useApiProviderForm() {
  const form = use(ApiProviderFormContext)
  if (!form) {
    throw new Error("ProviderEditor form fields require a CustomProviderEditor Provider")
  }
  return form
}

function CustomProvider({
  providerConfig,
  form,
  duplicate,
  delete: deleteProvider,
  children,
}: {
  providerConfig: APIProviderConfig
  form: ProviderForm
  duplicate: () => Promise<void>
  delete: () => Promise<void>
  children: React.ReactNode
}) {
  const { theme } = useTheme()
  const provider = API_PROVIDER_ITEMS[providerConfig.provider]
  const value = useProviderEditorValue({
    identity: {
      id: providerConfig.id,
      logo: provider.logo(theme),
      name: providerConfig.name,
    },
    providerType: providerConfig.provider,
    duplicate,
    delete: deleteProvider,
  })

  return (
    <ProviderEditorContext value={value}>
      <ApiProviderFormContext value={form}>{children}</ApiProviderFormContext>
    </ProviderEditorContext>
  )
}

function Form({ children }: { children: React.ReactNode }) {
  const form = useApiProviderForm()
  return <form.AppForm>{children}</form.AppForm>
}

function Identity() {
  const { identity } = useProviderEditor().state
  const { theme } = useTheme()
  if (identity.vendor !== undefined) {
    return (
      <ModelIcon
        vendor={identity.vendor}
        name={identity.name}
        theme={theme}
        size="base"
        textClassName="font-medium"
      />
    )
  }
  return (
    <ProviderIcon
      logo={identity.logo}
      name={identity.name}
      size="base"
      textClassName="font-medium"
    />
  )
}

function Attribution({ children }: { children: React.ReactNode }) {
  return <p className="text-sm leading-6 text-muted-foreground">{children}</p>
}

function ConfigHeader() {
  const form = useApiProviderForm()
  const providerType = useSelector(form.store, (state) => state.values.provider)
  const apiKey = useSelector(form.store, (state) => state.values.apiKey)
  return <ProviderConfigHeader providerType={providerType} apiKey={apiKey} />
}

function NameField() {
  const form = useApiProviderForm()
  const providerId = useProviderEditor().state.identity.id
  const providersConfig = useAtomValue(configFieldsAtomMap.providersConfig)

  return (
    <form.AppField
      name="name"
      validators={{
        onChange: ({ value }) => {
          // Two providers may have one name (sync keeps both of two made
          // alike on two devices), and every save runs this check: only a
          // name the user gives this provider here is checked.
          const stored = providersConfig.find((provider) => provider.id === providerId)
          if (value === stored?.name) return undefined
          const providerWithSameName = providersConfig.find(
            (provider) => provider.name === value && provider.id !== providerId,
          )
          return providerWithSameName
            ? i18n.t("options.apiProviders.form.duplicateProviderName", [value])
            : undefined
        },
      }}
    >
      {(field) => (
        <field.InputFieldAutoSave label={i18n.t("options.apiProviders.form.fields.name")} />
      )}
    </form.AppField>
  )
}

function DescriptionField() {
  const form = useApiProviderForm()
  return (
    <form.AppField name="description">
      {(field) => (
        <field.InputFieldAutoSave label={i18n.t("options.apiProviders.form.fields.description")} />
      )}
    </form.AppField>
  )
}

function ConnectionFields() {
  const form = useApiProviderForm()
  return (
    <>
      <APIKeyField form={form} />
      <ProviderURLField form={form} />
    </>
  )
}

function ProviderSpecificFields() {
  return <ProviderSpecificSettingsField form={useApiProviderForm()} />
}

function TranslationModelFields() {
  const form = useApiProviderForm()
  return (
    <>
      <TranslateModelSelector form={form} />
      <ReasoningField form={form} />
    </>
  )
}

/** What Chat sends the provider's model: whether that takes images. */
function ChatFields() {
  return <ChatImagesField form={useApiProviderForm()} />
}

function AdvancedFields() {
  const form = useApiProviderForm()
  return (
    <AdvancedOptionsSection>
      <TemperatureField form={form} />
      <ProviderOptionsField form={form} />
      <ProviderHeadersField form={form} />
    </AdvancedOptionsSection>
  )
}

function Assignments({
  children,
  defaultOpen = false,
  className,
}: {
  children: React.ReactNode
  defaultOpen?: boolean
  /** For the list of rows. */
  className?: string
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen)

  return (
    <Collapsible open={isOpen} onOpenChange={setIsOpen}>
      <CollapsibleTrigger className="flex cursor-pointer items-center gap-2 py-2 text-sm text-muted-foreground hover:text-foreground">
        <IconChevronRight
          className={cn("size-4 transition-transform duration-200", isOpen && "rotate-90")}
        />
        <span>{i18n.t("options.apiProviders.featureProviders.title")}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className={cn("flex flex-col gap-3 touch:pt-3", className)}>{children}</div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function AssignmentRow({
  checked,
  children,
  disabled = false,
  upgradeTo,
  onCheckedChange,
  renderTrailing,
}: {
  checked: boolean
  children: React.ReactNode
  disabled?: boolean
  upgradeTo?: HostedAiUpgradePlan
  onCheckedChange: (checked: boolean) => void
  /**
   * A control at the row's end, such as the use's reasoning level. Given the
   * id of the row's name, so the control can be named after the row.
   */
  renderTrailing?: (nameId: string) => React.ReactNode
}) {
  const nameId = useId()
  // A wrapping label gives the switch its accessible name and makes the text
  // itself a click target. The badge is a sibling of the label text rather
  // than part of it, so the row's text node stays exactly the feature name.
  const label = (
    <label className="flex w-fit items-center gap-2">
      <Switch checked={checked} disabled={checked || disabled} onCheckedChange={onCheckedChange} />
      <span id={nameId} className="text-sm wrap-anywhere">
        {children}
      </span>
      {upgradeTo && <UpgradePlanBadge plan={upgradeTo} />}
    </label>
  )
  if (renderTrailing === undefined) {
    return label
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      {/* The name wraps, down to 120px with its switch, before the control goes under it. Much more
          would put the menus under their names in English on a 360px phone. A few long words still
          break, such as «предложения» in Russian. */}
      <div className="min-w-30 flex-1">{label}</div>
      {renderTrailing(nameId)}
    </div>
  )
}

function CompatibleFeatureAssignments() {
  const {
    state: {
      assignmentTarget: { providerId, providerType },
    },
    actions,
  } = useProviderEditor()
  const config = useAtomValue(configAtom)

  if (!providerType) {
    return null
  }

  return getAvailableFeatureKeys(config)
    .filter(
      (featureKey) =>
        FEATURE_PROVIDER_DEFS[featureKey].isProvider(providerType) &&
        // While translationOnly page mode is active, providers without markup
        // support cannot take the page-translate assignment (translation-only-gate.ts).
        !(
          featureKey === "pageTranslation" &&
          config.pageTranslation.mode === "translationOnly" &&
          !providerSupportsTranslationOnlyMode(providerType)
        ),
    )
    .map((featureKey) => {
      const isAssigned = FEATURE_PROVIDER_DEFS[featureKey].getProviderId(config) === providerId
      return (
        <AssignmentRow
          key={featureKey}
          checked={isAssigned}
          onCheckedChange={(checked) => {
            if (checked) void actions.assignFeature(featureKey)
          }}
        >
          {i18n.t(getFeatureLabelI18nKey(featureKey))}
        </AssignmentRow>
      )
    })
}

function LanguageDetectionAssignment({
  disabled = false,
  upgradeTo,
}: {
  disabled?: boolean
  upgradeTo?: HostedAiUpgradePlan
} = {}) {
  const {
    state: {
      assignmentTarget: { providerId, providerType },
    },
    actions,
  } = useProviderEditor()
  const config = useAtomValue(configAtom)

  // Built-in providers have no local providerType, but declare this capability
  // in the provider registry. Local non-LLM providers still cannot take it.
  if (providerType && !isLLMProvider(providerType)) {
    return null
  }

  const isAssigned =
    config.languageDetection.mode === "llm" && config.languageDetection.providerId === providerId

  return (
    <AssignmentRow
      checked={isAssigned}
      disabled={disabled}
      upgradeTo={upgradeTo}
      onCheckedChange={(checked) => {
        if (checked) void actions.assignLanguageDetection()
      }}
    >
      {i18n.t("options.apiProviders.languageDetection.title")}
    </AssignmentRow>
  )
}

/**
 * A single feature row (from FEATURE_KEYS) for the built-in provider editors.
 * Local API providers keep using CompatibleFeatureAssignments; this row exists
 * so the built-in editors can offer their hosted-capable features without
 * pretending to a providerType. `upgradeTo` is the plan this account lacks for
 * it (badged), `disabled` the viewer's actual access.
 */
function FeatureAssignment({
  featureKey,
  disabled = false,
  upgradeTo,
  renderTrailing,
}: {
  featureKey: FeatureKey
  disabled?: boolean
  upgradeTo?: HostedAiUpgradePlan
  /** Shown at the row's end while the feature runs on this provider; see AssignmentRow. */
  renderTrailing?: (nameId: string) => React.ReactNode
}) {
  const {
    state: {
      assignmentTarget: { providerId },
    },
    actions,
  } = useProviderEditor()
  const config = useAtomValue(configAtom)
  const isAssigned = FEATURE_PROVIDER_DEFS[featureKey].getProviderId(config) === providerId

  return (
    <AssignmentRow
      checked={isAssigned}
      disabled={disabled}
      upgradeTo={upgradeTo}
      onCheckedChange={(checked) => {
        if (checked) void actions.assignFeature(featureKey)
      }}
      renderTrailing={renderTrailing && ((nameId) => (isAssigned ? renderTrailing(nameId) : null))}
    >
      {i18n.t(getFeatureLabelI18nKey(featureKey))}
    </AssignmentRow>
  )
}

function CustomActionAssignments({
  disabled = false,
  upgradeTo,
  renderTrailing,
}: {
  disabled?: boolean
  upgradeTo?: HostedAiUpgradePlan
  /** Shown at the end of the row of an action that runs on this provider; see AssignmentRow. */
  renderTrailing?: (actionId: string, nameId: string) => React.ReactNode
}) {
  const {
    state: {
      assignmentTarget: { providerId, providerType },
    },
    actions,
  } = useProviderEditor()
  const config = useAtomValue(configAtom)
  const lockedRecords = useAtomValue(configSyncLockedAtom)

  if (providerType && !isLLMProvider(providerType)) {
    return null
  }

  // Not one a newer build changed: this build does not change it (`locked.ts`).
  const assignable = getSelectionToolbarActions(config.selectionToolbar).filter(
    (action) => !isLockedAction(lockedRecords, action.id),
  )
  return assignable.map((action) => {
    const isAssigned = action.providerId === providerId
    return (
      <AssignmentRow
        key={action.id}
        checked={isAssigned}
        disabled={disabled}
        upgradeTo={upgradeTo}
        onCheckedChange={(checked) => {
          if (checked) void actions.assignCustomAction(action.id)
        }}
        renderTrailing={
          renderTrailing && ((nameId) => (isAssigned ? renderTrailing(action.id, nameId) : null))
        }
      >
        {action.name}
      </AssignmentRow>
    )
  })
}

function DuplicateButton() {
  const duplicate = useRequiredProviderCommand("duplicate")
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => void duplicate()}>
      {i18n.t("options.apiProviders.form.duplicate")}
    </Button>
  )
}

function DeleteButton() {
  const deleteProvider = useRequiredProviderCommand("delete")
  const [open, setOpen] = useState(false)

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button type="button" variant="destructive" size="sm" />}>
        {i18n.t("options.apiProviders.form.delete")}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {i18n.t("options.apiProviders.form.deleteDialog.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {i18n.t("options.apiProviders.form.deleteDialog.description")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            {i18n.t("options.apiProviders.form.deleteDialog.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => void deleteProvider()}>
            {i18n.t("options.apiProviders.form.deleteDialog.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export const ProviderEditor = {
  Form,
  Identity,
  Attribution,
  ConfigHeader,
  NameField,
  DescriptionField,
  ConnectionFields,
  ProviderSpecificFields,
  TranslationModelFields,
  ChatFields,
  AdvancedFields,
  Assignments,
  AssignmentRow,
  CompatibleFeatureAssignments,
  FeatureAssignment,
  LanguageDetectionAssignment,
  CustomActionAssignments,
  DuplicateButton,
  DeleteButton,
}

export const BuiltInProviderEditor = {
  Provider: BuiltInProvider,
}

export const CustomProviderEditor = {
  Provider: CustomProvider,
}
