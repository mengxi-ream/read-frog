// @vitest-environment jsdom
import type { CustomActionRequest } from "../atoms"
import type { Config } from "@/types/config/config"
import { cleanup, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { ANALYTICS_SURFACE } from "@/types/analytics"
import { configAtom } from "@/utils/atoms/config"
import { configSyncLockedAtom } from "@/utils/config-sync/locked"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { getBuiltInDictionaryAction } from "@/utils/custom-actions"
import { DOCUMENT_PAGE_SOURCE } from "@/utils/page-source"
import { customActionRequestAtom } from "../atoms"
import { CustomActionPanel } from "../custom-action-panel"

vi.mock("@/utils/config-sync/locked", async (importOriginal) => {
  const { atom } = await import("jotai")
  return {
    ...(await importOriginal<typeof import("@/utils/config-sync/locked")>()),
    // Set by the test, not read from storage.
    configSyncLockedAtom: atom<ReadonlySet<string>>(new Set<string>()),
  }
})
vi.mock("@/components/ui/selection-popover/selection-toolbar-footer-content", () => ({
  SelectionToolbarFooterContent: () => null,
  SelectionToolbarProviderSelect: ({ value }: { value: string }) => (
    <div data-testid="provider-select">{value}</div>
  ),
}))
vi.mock("@/components/llm-providers/use-hosted-ai-provider-options", () => ({
  useHostedAiProviderOptions: (_capability: string, providers: unknown[]) => providers,
}))
vi.mock("@/components/llm-providers/use-built-in-ai-models", () => ({
  useBuiltInAiModels: () => ({ models: [], isLive: false }),
}))
vi.mock("../use-custom-action-execution", () => ({
  buildCustomActionExecutionPlan: () => ({ executionContext: null, error: null }),
  useCustomActionExecution: () => ({ error: null, isRunning: false, result: null, thinking: null }),
  useCustomActionWebPageContext: () => null,
}))

const request: CustomActionRequest = {
  actionId: "x",
  selectionText: "word",
  cleanSelection: "word",
  contextText: "",
  page: DOCUMENT_PAGE_SOURCE,
  surface: ANALYTICS_SURFACE.SELECTION_TOOLBAR,
  noteOrigin: null,
  readAloud: { key: "selection:1", text: "word", origin: {} },
  sessionKey: 1,
  rerunNonce: 0,
}

async function renderPicker(locked: string[]) {
  const config: Config = structuredClone(DEFAULT_CONFIG)
  config.selectionToolbar.customActions = [
    { ...structuredClone(getBuiltInDictionaryAction(DEFAULT_CONFIG.selectionToolbar)), id: "x" },
  ]
  // What the config atom reads once mounted.
  await fakeBrowser.storage.local.set({ [CONFIG_STORAGE_KEY]: config })
  const store = createStore()
  store.set(configAtom, config)
  store.set(customActionRequestAtom, request)
  store.set(configSyncLockedAtom, new Set(locked))
  render(
    <Provider store={store}>
      <CustomActionPanel.Root>
        <CustomActionPanel.ProviderSelect />
      </CustomActionPanel.Root>
    </Provider>,
  )
}

describe("the action panel's provider picker", () => {
  afterEach(async () => {
    cleanup()
    await fakeBrowser.storage.local.clear()
  })

  it("is there for an action this build can change", async () => {
    await renderPicker([])

    expect(screen.getByTestId("provider-select")).toBeInTheDocument()
  })

  // As on the options page: no sync notes a change of it, and the update
  // lands the cloud's copy over one.
  it("is not there for an action a newer build changed", async () => {
    await renderPicker(["ai_action/x"])

    expect(screen.queryByTestId("provider-select")).not.toBeInTheDocument()
  })
})
