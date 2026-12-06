// @vitest-environment jsdom
import type { APIProviderConfig } from "@/types/config/provider"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { AutosaveBoundary } from "@/components/form/autosave-navigation"
import { toAutosaveSession } from "@/components/form/use-autosave"
import { ThemeProvider } from "@/components/providers/theme-provider"
import { isAPIProviderConfig } from "@/types/config/provider"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { CustomProviderEditor, ProviderEditor, useProviderForm } from "../provider-editor"

// The provider's name in its editor: the real form, its validation and its
// autosave, with the write itself left out.

type Save = (
  providerConfig: APIProviderConfig,
  changes: Partial<APIProviderConfig>,
) => Promise<void>

function Editor({ providerConfig, save }: { providerConfig: APIProviderConfig; save: Save }) {
  const { form, autosave } = useProviderForm(providerConfig, save)
  return (
    <AutosaveBoundary session={toAutosaveSession(autosave)}>
      <CustomProviderEditor.Provider
        providerConfig={providerConfig}
        form={form}
        duplicate={async () => {}}
        delete={async () => {}}
      >
        <ProviderEditor.Form>
          <ProviderEditor.NameField />
          <ProviderEditor.DescriptionField />
        </ProviderEditor.Form>
      </CustomProviderEditor.Provider>
    </AutosaveBoundary>
  )
}

/** Edits the default OpenAI provider, next to another provider `other` makes of it. */
async function setup(other: (openai: APIProviderConfig) => { id: string; name: string }) {
  const config = structuredClone(DEFAULT_CONFIG)
  const openai = config.providersConfig.find((provider) => provider.id === "openai-default")
  if (!openai || !isAPIProviderConfig(openai)) {
    throw new Error("Expected the default OpenAI provider")
  }
  config.providersConfig.push({ ...structuredClone(openai), ...other(openai) })
  // The config atom reads storage when it mounts.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  const save = vi.fn<Save>(async () => {})
  render(
    <Provider store={store}>
      <ThemeProvider forcedTheme="light">
        <Editor providerConfig={openai} save={save} />
      </ThemeProvider>
    </Provider>,
  )
  return { save }
}

describe("a provider's name", () => {
  // Sync keeps both of two providers made alike on two devices.
  it("that another provider has too does not keep a change of the provider from saving", async () => {
    const { save } = await setup((openai) => ({ id: "made-alike", name: openai.name }))

    fireEvent.change(screen.getByLabelText("options.apiProviders.form.fields.description"), {
      target: { value: "Work" },
    })

    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 3_000 })
    expect(save.mock.calls[0]![1]).toEqual({ description: "Work" })
  })

  it("is refused when the user gives the provider one another provider has", async () => {
    const { save } = await setup(() => ({ id: "gateway", name: "Gateway" }))

    fireEvent.change(screen.getByLabelText("options.apiProviders.form.fields.name"), {
      target: { value: "Gateway" },
    })

    expect(
      await screen.findByText("options.apiProviders.form.duplicateProviderName"),
    ).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect(save).not.toHaveBeenCalled()
  })
})
