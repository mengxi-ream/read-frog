import type { APIProviderConfig } from "@read-frog/providers"
// @vitest-environment jsdom
import type { ReactNode } from "react"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { useEffect, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AutosaveContext, toAutosaveSession } from "@/components/form/use-autosave"
import { updateProviderConfig } from "@/utils/atoms/provider"
import { useProviderForm } from "../../provider-editor"
import { ProviderOptionsField } from "../provider-options-field"

vi.mock("#imports", () => ({
  i18n: {
    t: (key: string) => key,
  },
}))

vi.mock("@/components/help-tooltip", () => ({
  HelpTooltip: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))

vi.mock("@/components/ui/json-code-editor", () => ({
  JSONCodeEditor: ({
    value,
    onChange,
    onBlur,
    onFocus,
    placeholder,
  }: {
    value?: string
    onChange?: (value: string) => void
    onBlur?: () => void
    onFocus?: () => void
    placeholder?: string
  }) => (
    <textarea
      aria-label="provider-options-editor"
      value={value}
      placeholder={placeholder}
      onBlur={onBlur}
      onChange={(event) => onChange?.(event.target.value)}
      onFocus={onFocus}
    />
  ),
}))

const baseProviderConfig: APIProviderConfig = {
  id: "provider-1",
  name: "OpenAI",
  enabled: true,
  provider: "openai",
  model: {
    model: "gpt-5.4-mini",
    isCustomModel: false,
    customModel: null,
  },
  providerOptions: undefined,
}

function ProviderOptionsFieldHarness({
  initialConfig,
  externalProviderOptions,
  submitDelayMs = 0,
}: {
  initialConfig: APIProviderConfig
  externalProviderOptions?: Record<string, unknown>
  submitDelayMs?: number
}) {
  const [providerConfig, setProviderConfig] = useState(initialConfig)
  const { form, autosave } = useProviderForm(providerConfig, async (value) => {
    if (submitDelayMs > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, submitDelayMs))
    }

    setProviderConfig(submitDelayMs > 0 ? structuredClone(value) : value)
  })

  useEffect(() => {
    autosave.reconcile(providerConfig)
  }, [providerConfig, autosave])

  return (
    <AutosaveContext value={toAutosaveSession(autosave)}>
      <>
        <ProviderOptionsField form={form} />
        <button
          type="button"
          onClick={() => {
            if (externalProviderOptions === undefined) {
              return
            }

            setProviderConfig(
              updateProviderConfig(providerConfig, {
                providerOptions: externalProviderOptions,
              }) as APIProviderConfig,
            )
          }}
        >
          apply-external
        </button>
      </>
    </AutosaveContext>
  )
}

describe("providerOptionsField", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it("preserves local formatting when a successful editor save echoes back through the form", async () => {
    render(<ProviderOptionsFieldHarness initialConfig={baseProviderConfig} />)

    const editor = screen.getByLabelText("provider-options-editor")
    fireEvent.focus(editor)
    fireEvent.change(editor, { target: { value: '{"reasoningEffort":"minimal"}' } })

    await act(async () => {
      vi.advanceTimersByTime(500)
      await Promise.resolve()
    })

    expect(screen.getByLabelText("provider-options-editor")).toHaveValue(
      '{"reasoningEffort":"minimal"}',
    )
  })

  it("keeps focused draft edits when a delayed autosave echo arrives", async () => {
    render(<ProviderOptionsFieldHarness initialConfig={baseProviderConfig} submitDelayMs={100} />)

    const editor = screen.getByLabelText("provider-options-editor")
    fireEvent.focus(editor)
    fireEvent.change(editor, { target: { value: '{"reasoningEffort":"minimal"}' } })

    await act(async () => {
      vi.advanceTimersByTime(500)
      await Promise.resolve()
    })

    fireEvent.change(editor, { target: { value: '{"reasoningEffort":"low"}' } })

    await act(async () => {
      vi.advanceTimersByTime(100)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByLabelText("provider-options-editor")).toHaveValue(
      '{"reasoningEffort":"low"}',
    )
  })

  it("shows the matched recommended provider options as the placeholder when the value is empty", () => {
    render(<ProviderOptionsFieldHarness initialConfig={baseProviderConfig} />)

    expect(screen.getByLabelText("provider-options-editor")).toHaveAttribute(
      "placeholder",
      JSON.stringify({ reasoningEffort: "none" }, null, 2),
    )
  })

  it("uses the current model recommendation for the placeholder", () => {
    render(
      <ProviderOptionsFieldHarness
        initialConfig={{
          ...baseProviderConfig,
          provider: "alibaba",
          model: {
            model: "qwen4-max",
            isCustomModel: false,
            customModel: null,
          },
        }}
      />,
    )

    expect(screen.getByLabelText("provider-options-editor")).toHaveAttribute(
      "placeholder",
      JSON.stringify({ enableThinking: false }, null, 2),
    )
  })

  it("matches recommendations by model name even when the provider differs", () => {
    render(
      <ProviderOptionsFieldHarness
        initialConfig={{
          ...baseProviderConfig,
          provider: "groq",
          model: {
            model: "qwen/qwen3.8-27b",
            isCustomModel: false,
            customModel: null,
          },
        }}
      />,
    )

    expect(screen.getByLabelText("provider-options-editor")).toHaveAttribute(
      "placeholder",
      JSON.stringify({ reasoningEffort: "none" }, null, 2),
    )
  })

  it("shows OpenRouter's low-effort recommendation for an OpenRouter Gemini model", () => {
    render(
      <ProviderOptionsFieldHarness
        initialConfig={{
          ...baseProviderConfig,
          name: "OpenRouter",
          provider: "openrouter",
          baseURL: "https://openrouter.ai/api/v1",
          model: {
            model: "google/gemini-3.5-flash-lite",
            isCustomModel: true,
            customModel: "google/gemini-4-neon",
          },
        }}
      />,
    )

    expect(screen.getByLabelText("provider-options-editor")).toHaveAttribute(
      "placeholder",
      JSON.stringify({ reasoningEffort: "low" }, null, 2),
    )
  })

  it("prefers the provider's own recommendation over the shared one for the same model", () => {
    render(
      <ProviderOptionsFieldHarness
        initialConfig={{
          ...baseProviderConfig,
          name: "Alibaba",
          provider: "alibaba",
          model: {
            model: "deepseek-v4-pro",
            isCustomModel: false,
            customModel: null,
          },
        }}
      />,
    )

    expect(screen.getByLabelText("provider-options-editor")).toHaveAttribute(
      "placeholder",
      JSON.stringify({ enableThinking: false }, null, 2),
    )
  })

  it("preserves an incomplete local JSON draft when an external update arrives", async () => {
    const externalProviderOptions = { enableThinking: false }

    render(
      <ProviderOptionsFieldHarness
        initialConfig={{
          ...baseProviderConfig,
          providerOptions: externalProviderOptions,
        }}
        externalProviderOptions={externalProviderOptions}
      />,
    )

    const editor = screen.getByLabelText("provider-options-editor")
    fireEvent.focus(editor)
    fireEvent.change(editor, { target: { value: "{" } })
    fireEvent.blur(editor)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "apply-external" }))
      await Promise.resolve()
    })

    expect(screen.getByLabelText("provider-options-editor")).toHaveValue("{")
  })

  it("accepts external JSON when the editor has no local changes", async () => {
    render(
      <ProviderOptionsFieldHarness
        initialConfig={baseProviderConfig}
        externalProviderOptions={{ temperature: 0 }}
      />,
    )
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "apply-external" }))
    })
    expect(screen.getByLabelText("provider-options-editor")).toHaveValue(
      JSON.stringify({ temperature: 0 }, null, 2),
    )
  })

  it("keeps an explicit empty object instead of falling back to the placeholder value", async () => {
    render(<ProviderOptionsFieldHarness initialConfig={baseProviderConfig} />)

    const editor = screen.getByLabelText("provider-options-editor")
    fireEvent.change(editor, { target: { value: "{}" } })

    await act(async () => {
      vi.advanceTimersByTime(500)
      await Promise.resolve()
    })

    expect(screen.getByLabelText("provider-options-editor")).toHaveValue("{}")
  })
})
