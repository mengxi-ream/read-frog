// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ProviderOptionsRecommendationTrigger } from "../provider-options-recommendation-trigger"

vi.mock("#imports", () => ({
  i18n: {
    t: (key: string) => key,
  },
}))

vi.mock("@/components/ui/json-code-editor", () => ({
  JSONCodeEditor: ({ value, placeholder }: { value?: string; placeholder?: string }) => (
    <pre data-testid="provider-options-preview">{value || placeholder}</pre>
  ),
}))

describe("providerOptionsRecommendationTrigger", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it("does not render a trigger when the current model has no recommendation", () => {
    render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openai"
        modelId="plain-model"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(
      screen.queryByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
      }),
    ).not.toBeInTheDocument()
  })

  it("does not render a trigger for GPT-5 chat-latest models", () => {
    render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openai"
        modelId="gpt-5.3-chat-latest"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(
      screen.queryByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
      }),
    ).not.toBeInTheDocument()
  })

  it("flashes once when the model starts matching a new recommendation rule", () => {
    const { rerender } = render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openai"
        modelId="gpt-5-mini"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    const trigger = screen.getByRole("button", {
      name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
    })
    expect(trigger.className).not.toContain("text-primary")

    rerender(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openai"
        modelId="gpt-5.4-mini"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(trigger.className).toContain("text-primary")

    act(() => {
      vi.advanceTimersByTime(1400)
    })

    expect(trigger.className).not.toContain("text-primary")
  })

  it("shows the recommendation preview and applies it on demand", () => {
    const onApply = vi.fn<(...args: any[]) => any>()

    render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openai"
        modelId="gpt-5.4-mini"
        onApply={onApply}
      />,
    )

    fireEvent.click(
      screen.getByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
      }),
    )

    expect(
      screen.getByText("options.apiProviders.form.providerOptionsRecommendationTitle"),
    ).toBeInTheDocument()
    expect(screen.getByTestId("provider-options-preview")).toHaveTextContent(
      '"reasoningEffort": "none"',
    )

    fireEvent.click(
      screen.getByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationApply",
      }),
    )

    expect(onApply).toHaveBeenCalledWith({ reasoningEffort: "none" })
  })

  it("does not render Kimi instruct recommendations based on model name alone", () => {
    render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="togetherai"
        modelId="moonshotai/Kimi-K2-Instruct"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(
      screen.queryByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
      }),
    ).not.toBeInTheDocument()
  })

  function getTrigger() {
    return screen.getByRole("button", {
      name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
    })
  }

  function openPreview() {
    fireEvent.click(getTrigger())
    return screen.getByTestId("provider-options-preview")
  }

  it("recommends low reasoning effort for an OpenRouter Gemini model", () => {
    const onApply = vi.fn<(...args: any[]) => any>()

    render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openrouter"
        modelId="google/gemini-4-neon"
        onApply={onApply}
      />,
    )

    expect(openPreview()).toHaveTextContent('"reasoningEffort": "low"')

    fireEvent.click(
      screen.getByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationApply",
      }),
    )

    expect(onApply).toHaveBeenCalledWith({ reasoningEffort: "low" })
  })

  it("does not apply OpenRouter's recommendation to the same model id on another provider", () => {
    render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openai-compatible"
        modelId="google/gemini-4-neon"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(
      screen.queryByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
      }),
    ).not.toBeInTheDocument()
  })

  it.each([
    {
      name: "Alibaba DeepSeek",
      provider: "alibaba" as const,
      modelId: "deepseek-v4-pro",
      expected: '"enableThinking": false',
    },
    {
      name: "Mistral GLM",
      provider: "mistral" as const,
      modelId: "zai-glm-5-3",
      expected: '"reasoningEffort": "low"',
    },
  ])("uses the $name recommendation scoped to its provider", ({ provider, modelId, expected }) => {
    render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider={provider}
        modelId={modelId}
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(openPreview()).toHaveTextContent(expected)
  })

  it("flashes when an OpenRouter model id starts matching a recommendation", () => {
    const { rerender } = render(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openrouter"
        modelId="openai/gpt-4.1-mini"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(
      screen.queryByRole("button", {
        name: "options.apiProviders.form.providerOptionsRecommendationTrigger",
      }),
    ).not.toBeInTheDocument()

    rerender(
      <ProviderOptionsRecommendationTrigger
        providerId="provider-1"
        provider="openrouter"
        modelId="google/gemini-4-neon"
        onApply={vi.fn<(...args: any[]) => any>()}
      />,
    )

    expect(getTrigger().className).toContain("text-primary")
  })
})
