import type { Config as SeedConfig } from "@/types/config/config"
import type { APIProviderConfig } from "@/types/config/provider"
// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { ThemeProvider } from "@/components/providers/theme-provider"
import { isAPIProviderConfig } from "@/types/config/provider"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_SYNC_LOCKED_STORAGE_KEY } from "@/utils/config-sync/constants"
import { configSyncLockedAtom } from "@/utils/config-sync/locked"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { BUILT_IN_DICTIONARY_ACTION_ID } from "@/utils/constants/custom-action"
import { DEFAULT_BUILT_IN_AI_PROVIDER_ID } from "@/utils/constants/provider-ids"
import { getBuiltInDictionaryAction, getSelectionToolbarActions } from "@/utils/custom-actions"
import {
  BuiltInProviderEditor,
  CustomProviderEditor,
  ProviderEditor,
  useProviderForm,
  useProviderEditor,
} from "../api-providers/providers-config/provider-editor"
import {
  ActionEditor,
  BuiltInActionEditor,
  CustomActionEditor,
  useActionEditor,
} from "../custom-actions/action-config-form/action-editor"

function seedConfig(store: ReturnType<typeof createStore>, config: SeedConfig) {
  void fakeBrowser.storage.local.set({ config })
  store.set(configAtom, config)
}

function ActionContextProbe() {
  useActionEditor()
  return null
}

function ProviderContextProbe() {
  useProviderEditor()
  return null
}

function DeleteActionProbe() {
  const deleteAction = useActionEditor().actions.delete
  if (!deleteAction) {
    throw new Error("Expected custom action delete command")
  }

  return (
    <button type="button" onClick={() => void deleteAction()}>
      Delete action
    </button>
  )
}

function createConfigStore() {
  const store = createStore()
  seedConfig(store, structuredClone(DEFAULT_CONFIG))
  return store
}

function CustomProviderAssignments({ providerConfig }: { providerConfig: APIProviderConfig }) {
  const { form } = useProviderForm(providerConfig, async () => {})

  return (
    <CustomProviderEditor.Provider
      providerConfig={providerConfig}
      form={form}
      duplicate={async () => {}}
      delete={async () => {}}
    >
      <ProviderEditor.Assignments defaultOpen>
        <ProviderEditor.CustomActionAssignments />
      </ProviderEditor.Assignments>
    </CustomProviderEditor.Provider>
  )
}

describe("editor compound component contexts", () => {
  it("fails fast when an ActionEditor component is outside its provider", () => {
    expect(() => render(<ActionContextProbe />)).toThrow(
      "ActionEditor components must be rendered inside an ActionEditor Provider",
    )
  })

  it("fails fast when a ProviderEditor component is outside its provider", () => {
    expect(() => render(<ProviderContextProbe />)).toThrow(
      "ProviderEditor components must be rendered inside a ProviderEditor Provider",
    )
  })

  it("fails fast when Delete is composed for a built-in action", () => {
    const store = createConfigStore()
    const action = getBuiltInDictionaryAction(store.get(configAtom).selectionToolbar)

    expect(() =>
      render(
        <Provider store={store}>
          <BuiltInActionEditor.Provider action={action}>
            <ActionEditor.DeleteButton />
          </BuiltInActionEditor.Provider>
        </Provider>,
      ),
    ).toThrow("ActionEditor.delete is unavailable in this composition")
  })

  it("fails fast when Duplicate is composed for the built-in provider", () => {
    const store = createConfigStore()

    expect(() =>
      render(
        // The built-in editor names its model from the model list, which status serves.
        <QueryClientProvider client={new QueryClient()}>
          <Provider store={store}>
            <BuiltInProviderEditor.Provider providerId={DEFAULT_BUILT_IN_AI_PROVIDER_ID}>
              <ProviderEditor.DuplicateButton />
            </BuiltInProviderEditor.Provider>
          </Provider>
        </QueryClientProvider>,
      ),
    ).toThrow("ProviderEditor.duplicate is unavailable in this composition")
  })

  it("resets Note suggestions to Dictionary when deleting its selected custom action", async () => {
    const store = createConfigStore()
    const config = structuredClone(store.get(configAtom))
    const action = {
      id: "note-suggestion-action",
      name: "Note suggestion Action",
      enabled: false,
      icon: "tabler:sparkles",
      providerId: config.selectionToolbar.builtInActions.dictionary.providerId,
      systemPrompt: "System prompt",
      prompt: "Prompt",
      outputSchema: [
        {
          id: "result",
          name: "result",
          type: "string" as const,
          description: "Result",
        },
      ],
    }
    config.selectionToolbar.customActions = [action]
    config.selectionToolbar.noteSuggestion.actionId = action.id
    seedConfig(store, config)

    render(
      <Provider store={store}>
        <CustomActionEditor.Provider action={action}>
          <DeleteActionProbe />
        </CustomActionEditor.Provider>
      </Provider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Delete action" }))

    await waitFor(() => {
      const selectionToolbar = store.get(configAtom).selectionToolbar
      expect(selectionToolbar.customActions).toEqual([])
      expect(selectionToolbar.noteSuggestion.actionId).toBe(BUILT_IN_DICTIONARY_ACTION_ID)
    })
  })

  it("assigns an action and enables a disabled custom provider through context actions", async () => {
    const store = createConfigStore()
    const config = structuredClone(store.get(configAtom))
    const providerConfig = config.providersConfig.find(
      (provider) => provider.id === "openai-default",
    )
    if (!providerConfig || !isAPIProviderConfig(providerConfig)) {
      throw new Error("Expected the default OpenAI provider")
    }
    config.providersConfig = config.providersConfig.map((provider) =>
      provider.id === providerConfig.id ? { ...provider, enabled: false } : provider,
    )
    seedConfig(store, config)
    const dictionary = getBuiltInDictionaryAction(config.selectionToolbar)

    render(
      <Provider store={store}>
        <ThemeProvider forcedTheme="light">
          <CustomProviderAssignments providerConfig={{ ...providerConfig, enabled: false }} />
        </ThemeProvider>
      </Provider>,
    )

    const assignmentRow = screen.getByText(dictionary.name).parentElement
    const assignmentSwitch = assignmentRow?.querySelector('[role="switch"]')
    if (!(assignmentSwitch instanceof HTMLElement)) {
      throw new Error("Expected the Dictionary assignment switch")
    }
    fireEvent.click(assignmentSwitch)

    await waitFor(() => {
      const updatedConfig = store.get(configAtom)
      expect(
        updatedConfig.providersConfig.find((provider) => provider.id === providerConfig.id)
          ?.enabled,
      ).toBe(true)
      expect(getBuiltInDictionaryAction(updatedConfig.selectionToolbar).providerId).toBe(
        providerConfig.id,
      )
    })
  })

  // A newer build changed it: this build does not change it (`locked.ts`).
  it("leaves out of a provider's assignments an action that needs an update", async () => {
    const store = createConfigStore()
    const config = store.get(configAtom)
    const providerConfig = config.providersConfig.find(
      (provider) => provider.id === "openai-default",
    )
    if (!providerConfig || !isAPIProviderConfig(providerConfig)) {
      throw new Error("Expected the default OpenAI provider")
    }
    const locked = [`builtin_action/${BUILT_IN_DICTIONARY_ACTION_ID}`]
    // What the locked list reads once mounted.
    await fakeBrowser.storage.local.set({ [CONFIG_SYNC_LOCKED_STORAGE_KEY]: locked })
    store.set(configSyncLockedAtom, new Set(locked))

    render(
      <Provider store={store}>
        <ThemeProvider forcedTheme="light">
          <CustomProviderAssignments providerConfig={providerConfig} />
        </ThemeProvider>
      </Provider>,
    )

    const [dictionary, ...others] = getSelectionToolbarActions(config.selectionToolbar)
    expect(dictionary!.id).toBe(BUILT_IN_DICTIONARY_ACTION_ID)
    expect(screen.queryByText(dictionary!.name)).not.toBeInTheDocument()
    for (const action of others) expect(screen.getByText(action.name)).toBeInTheDocument()
  })
})
