// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { describe, expect, it, vi } from "vitest"
import { storage } from "#imports"
import { configSchema } from "@/types/config/config"
import { configAtom } from "@/utils/atoms/config"
import { buildFreshDefaultConfig, DEFAULT_CONFIG } from "@/utils/constants/config"
import { i18n } from "@/utils/i18n"

// The background resets storage; here the page's own config is what counts.
vi.mock("@/utils/config-sync/reinstall-reset", () => ({
  resetConfigForReinstall: vi.fn<(defaults: Config) => Promise<void>>(async () => {}),
}))

const { RecoveryFallback } = await import("../recovery-fallback")

describe("the recovery page's reset", () => {
  // The page renders again as soon as the reset answers: with the config that
  // failed, should its storage watcher not have read the new one yet.
  it("puts the defaults in the page's config before it renders the page again", async () => {
    const failed = configSchema.parse({
      ...structuredClone(DEFAULT_CONFIG),
      sideContent: { width: 999 },
    })
    await storage.setItem("local:config", failed)
    const store = createStore()
    store.set(configAtom, failed)
    let atRecovery: Config | undefined
    const onRecovered = vi.fn<() => void>(() => {
      atRecovery = store.get(configAtom)
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Provider store={store}>
          <RecoveryFallback error={new Error("The page failed")} onRecovered={onRecovered} />
        </Provider>
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByText(i18n.t("errorRecovery.resetAction")))
    fireEvent.click(await screen.findByText(i18n.t("errorRecovery.resetDialog.confirm")))
    await waitFor(() => expect(onRecovered).toHaveBeenCalled())

    expect(atRecovery).toEqual(configSchema.parse(buildFreshDefaultConfig()))
  })
})
