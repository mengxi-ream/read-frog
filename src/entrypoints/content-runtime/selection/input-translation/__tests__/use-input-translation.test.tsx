// @vitest-environment jsdom

import type { BuiltInAiUpgradePlanRead } from "@/utils/hosted-ai/upgrade-plan"
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  closeBuiltInAiPrompt,
  useBuiltInAiPrompt,
} from "@/utils/content-runtime/built-in-ai-prompt"
import { useInputTranslation } from "../use-input-translation"

const {
  translate,
  trackFeatureUsedMock,
  config,
  inputAtom,
  providerAtom,
  toastAddMock,
  sendMessageMock,
  getUpgradePlanMock,
  resolvedProvider,
} = vi.hoisted(() => ({
  translate:
    vi.fn<
      (
        text: string,
        from: string,
        to: string,
        onTarget: (target: string) => void,
      ) => Promise<string>
    >(),
  trackFeatureUsedMock: vi.fn<(...args: unknown[]) => void>(),
  config: {
    enabled: true,
    fromLang: "cmn",
    toLang: "eng",
    enableCycle: false,
    providerId: "test",
    hotkey: "tripleSpace",
    shortcut: "Alt+Shift+K",
    timeThreshold: 300,
  },
  inputAtom: {},
  providerAtom: {},
  toastAddMock: vi.fn<(...args: any[]) => any>(),
  sendMessageMock: vi.fn<(...args: any[]) => any>(),
  getUpgradePlanMock: vi.fn<() => Promise<BuiltInAiUpgradePlanRead | null>>(),
  resolvedProvider: { value: {} } as { value: unknown },
}))

vi.mock("jotai", () => ({ useAtomValue: (atom: object) => (atom === inputAtom ? config : []) }))
vi.mock("@/utils/atoms/config", () => ({
  configFieldsAtomMap: { inputTranslation: inputAtom, providersConfig: providerAtom },
}))
vi.mock("@/utils/host/translate/translate-variants", () => ({ translateTextForInput: translate }))
vi.mock("@/components/ui/base-ui/toast", () => ({
  toastManager: { add: toastAddMock, close: vi.fn<() => void>() },
}))
vi.mock("@/utils/analytics", () => ({
  createFeatureUsageContext: () => ({}),
  trackFeatureUsed: trackFeatureUsedMock,
  trackBuiltInAiPromptShown: (properties: unknown) =>
    sendMessageMock("trackBuiltInAiPromptEvent", { event: "built_in_ai_prompt_shown", properties }),
  trackBuiltInAiPromptAction: vi.fn<() => void>(),
}))
vi.mock("@/utils/message", () => ({ sendMessage: sendMessageMock }))
vi.mock("@/utils/hosted-ai/upgrade-plan", () => ({ getBuiltInAiUpgradePlan: getUpgradePlanMock }))
// The quota-wall experiment has tests of its own; no account here is in it.
vi.mock("@/utils/hosted-ai/quota-wall-experiment", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/hosted-ai/quota-wall-experiment")>()),
  getQuotaWallArm: async () => undefined,
}))
vi.mock("@/utils/analytics-provider", () => ({
  UNKNOWN_FEATURE_PROVIDER: { provider: "unknown", backend_kind: "unknown" },
  classifyResolvedProvider: () => ({ provider: "openai", backend_kind: "llm" }),
}))
vi.mock("@/utils/providers/provider-registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/providers/provider-registry")>()),
  resolveProviderRefForCapability: () => resolvedProvider.value,
}))

function textarea(shadowDepth = 0) {
  const host = document.createElement("div")
  document.body.append(host)
  let root: HTMLElement | ShadowRoot = host
  for (let depth = 0; depth < shadowDepth; depth++) {
    const nestedHost = document.createElement("div")
    root.append(nestedHost)
    root = nestedHost.attachShadow({ mode: "open" })
  }
  const element = document.createElement("textarea")
  element.value = "你好"
  root.append(element)
  element.focus()
  return element
}

function space(element: HTMLElement) {
  fireEvent.keyDown(element, { key: " ", bubbles: true, composed: true })
  fireEvent.keyUp(element, { key: " ", bubbles: true, composed: true })
}

/** Alt+Shift+K, the way a keyboard sends it; false when something kept it from the page. */
function pressShortcut(element: HTMLElement, init: KeyboardEventInit = {}) {
  const notPrevented = fireEvent.keyDown(element, {
    key: "K",
    code: "KeyK",
    altKey: true,
    shiftKey: true,
    bubbles: true,
    composed: true,
    ...init,
  })
  fireEvent.keyUp(element, { key: "K", code: "KeyK", bubbles: true, composed: true })
  return notPrevented
}

/** A fresh `document.execCommand` to assert on: jsdom has none. */
function stubExecCommand() {
  const execCommand = vi.fn<(command: string, showUi?: boolean, value?: string) => boolean>(
    () => true,
  )
  Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand })
  return execCommand
}

/** A rich editor holding one <p> per line, an empty line held open by a <br>, as in ChatGPT. */
function reply(text: string) {
  const element = document.createElement("div")
  element.tabIndex = 0
  for (const line of text.split("\n")) {
    const paragraph = document.createElement("p")
    paragraph.append(line || document.createElement("br"))
    element.append(paragraph)
  }
  // jsdom does not implement isContentEditable.
  Object.defineProperty(element, "isContentEditable", { value: true })
  document.body.append(element)
  element.focus()
  return element
}

describe("input translation across editors", () => {
  beforeEach(() => {
    translate.mockReset().mockResolvedValue("Hello")
    trackFeatureUsedMock.mockReset()
    resolvedProvider.value = {}
    config.enableCycle = false
    sessionStorage.clear()
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: vi.fn<() => boolean>(() => true),
    })
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: vi.fn<() => void>(),
    })
  })

  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it("translates after three space presses in a regular textarea", async () => {
    const element = textarea()
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })
    expect(translate).toHaveBeenCalledWith("你好", "cmn", "eng", expect.any(Function))
  })

  it("asks for a new provider, sending nothing, when the chosen one is turned off or gone", async () => {
    // The config schema does not check the reference: a provider deleted or
    // turned off here, or on a synced device, is found where it is used.
    for (const [provider, title] of [
      [{ kind: "local", config: { enabled: false } }, "providerDisabled"],
      [null, "providerUnavailable"],
    ] as const) {
      resolvedProvider.value = provider
      toastAddMock.mockClear()
      const element = textarea()
      renderHook(useInputTranslation)
      await act(async () => {
        space(element)
        space(element)
        space(element)
      })

      expect(toastAddMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: `options.selectionToolbar.errors.${title}`,
          description: "configReference.reselectProvider",
        }),
      )
      cleanup()
    }
    expect(translate).not.toHaveBeenCalled()
  })

  it("asks with one toast however often the user tries", async () => {
    resolvedProvider.value = null
    toastAddMock.mockClear()
    const element = textarea()
    renderHook(useInputTranslation)
    for (let attempt = 0; attempt < 3; attempt++) {
      await act(async () => {
        space(element)
        space(element)
        space(element)
      })
    }

    // base-ui shows the toast of an id again rather than another one.
    expect(toastAddMock).toHaveBeenCalledTimes(3)
    for (const [toast] of toastAddMock.mock.calls) {
      expect(toast).toMatchObject({ id: "provider-needs-reselect" })
    }
  })

  it("takes the typed spaces out of a textarea before translating", async () => {
    const pending = Promise.withResolvers<string>()
    translate.mockReturnValueOnce(pending.promise)
    const execCommand = stubExecCommand()
    const element = textarea()
    element.value = "你好  "
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })

    expect(execCommand).toHaveBeenCalledWith("insertText", false, "你好")
    await act(async () => pending.resolve("Hello"))
  })

  it("leaves the spaces typed in a password field alone", async () => {
    const element = document.createElement("input")
    element.type = "password"
    element.value = "secret"
    document.body.append(element)
    element.focus()
    renderHook(useInputTranslation)
    const presses: boolean[] = []
    await act(async () => {
      for (let i = 0; i < 3; i++) {
        presses.push(fireEvent.keyDown(element, { key: " ", bubbles: true }))
      }
    })
    expect(presses).toEqual([true, true, true])
    expect(translate).not.toHaveBeenCalled()
  })

  it("reports the resolved target after cycling the input direction", async () => {
    config.enableCycle = true
    translate.mockImplementation(async (_text, _from, to, onTarget) => {
      onTarget(to)
      return "Hello"
    })
    const element = textarea()
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })

    expect(translate).toHaveBeenCalledWith("你好", "eng", "cmn", expect.any(Function))
    expect(trackFeatureUsedMock).toHaveBeenCalledWith(
      expect.objectContaining({ target_language: "cmn", char_count: 2, outcome: "success" }),
    )
  })

  it.each([1, 2])("translates a focused textarea inside %i shadow roots", async (depth) => {
    const element = textarea(depth)
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })
    expect(translate).toHaveBeenCalledWith("你好", "cmn", "eng", expect.any(Function))
  })

  it("reads one blank line between rich-text paragraphs as one blank line", async () => {
    const element = reply("你好\n\n谢谢分享")
    // What Chrome's innerText gives for it: two line breaks around each <p>, plus the <br>.
    Object.defineProperty(element, "innerText", { value: "你好\n\n\n\n\n谢谢分享" })
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })
    expect(translate).toHaveBeenCalledWith("你好\n\n谢谢分享", "cmn", "eng", expect.any(Function))
  })

  it("targets the original reply when focus changes during translation", async () => {
    const pending = Promise.withResolvers<string>()
    translate.mockReturnValueOnce(pending.promise)
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    const first = reply("第一条")
    const second = reply("第二条")
    renderHook(useInputTranslation)
    first.focus()
    await act(async () => {
      space(first)
      space(first)
      space(first)
    })
    second.focus()
    await act(async () => pending.resolve("First reply"))
    expect(document.activeElement).toBe(first)
    expect(post).toHaveBeenCalledWith(
      { type: "READ_FROG_INPUT_REPLACE", text: "First reply" },
      window.location.origin,
    )
    expect(second.textContent).toBe("第二条")
  })

  it("does not replace text the user edited while translation was pending", async () => {
    const pending = Promise.withResolvers<string>()
    translate.mockReturnValueOnce(pending.promise)
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    const element = reply("你好")
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })
    element.firstElementChild!.textContent = "你好，新内容"
    await act(async () => pending.resolve("Hello"))
    expect(post).not.toHaveBeenCalled()
  })

  it("does not write into another reply after the original editor was removed", async () => {
    const pending = Promise.withResolvers<string>()
    translate.mockReturnValueOnce(pending.promise)
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    const first = reply("第一条")
    const second = reply("第二条")
    renderHook(useInputTranslation)
    first.focus()
    await act(async () => {
      space(first)
      space(first)
      space(first)
    })
    first.remove()
    second.focus()
    await act(async () => pending.resolve("First reply"))
    expect(post).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(second)
  })
})

describe("input translation on a custom shortcut", () => {
  beforeEach(() => {
    translate.mockReset().mockResolvedValue("Hello")
    config.hotkey = "custom"
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: vi.fn<() => boolean>(() => true),
    })
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: vi.fn<() => void>(),
    })
  })

  afterEach(() => {
    config.hotkey = "tripleSpace"
    config.shortcut = "Alt+Shift+K"
    cleanup()
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  it("translates on the shortcut, and keeps the key from the page and the field", async () => {
    const element = textarea(1)
    const pageListener = vi.fn<() => void>()
    document.addEventListener("keydown", pageListener, true)
    renderHook(useInputTranslation)

    let notPrevented = true
    await act(async () => {
      notPrevented = pressShortcut(element)
    })

    expect(notPrevented).toBe(false)
    expect(pageListener).not.toHaveBeenCalled()
    expect(translate).toHaveBeenCalledWith("你好", "cmn", "eng", expect.any(Function))
    document.removeEventListener("keydown", pageListener, true)
  })

  it("leaves the field as typed while translating, and after a failure", async () => {
    const pending = Promise.withResolvers<string>()
    translate.mockReturnValueOnce(pending.promise)
    const execCommand = stubExecCommand()
    const element = textarea()
    element.value = "  你好\n"
    renderHook(useInputTranslation)
    await act(async () => {
      pressShortcut(element)
    })

    expect(translate).toHaveBeenCalledWith("你好", "cmn", "eng", expect.any(Function))
    expect(execCommand).not.toHaveBeenCalled()

    await act(async () => pending.reject(new Error("offline")))
    expect(execCommand).not.toHaveBeenCalled()
    expect(element.value).toBe("  你好\n")
  })

  it("no longer listens for three spaces", async () => {
    const element = textarea()
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })
    expect(translate).not.toHaveBeenCalled()
  })

  it("translates once while the shortcut is held", async () => {
    const element = textarea()
    renderHook(useInputTranslation)
    await act(async () => {
      pressShortcut(element)
    })
    let notPrevented = true
    await act(async () => {
      notPrevented = pressShortcut(element, { repeat: true })
    })
    expect(notPrevented).toBe(false)
    expect(translate).toHaveBeenCalledTimes(1)
  })

  it("leaves the keys to the page outside a text field and in a password field", async () => {
    const password = document.createElement("input")
    password.type = "password"
    password.value = "secret"
    document.body.append(password)
    renderHook(useInputTranslation)

    let inPassword = false
    let outside = false
    await act(async () => {
      password.focus()
      inPassword = pressShortcut(password)
      password.blur()
      outside = pressShortcut(document.body)
    })

    expect(inPassword).toBe(true)
    expect(outside).toBe(true)
    expect(translate).not.toHaveBeenCalled()
  })

  it("does nothing while no shortcut is recorded", async () => {
    config.shortcut = ""
    const element = textarea()
    renderHook(useInputTranslation)
    let notPrevented = false
    await act(async () => {
      notPrevented = pressShortcut(element)
      space(element)
      space(element)
      space(element)
    })
    expect(notPrevented).toBe(true)
    expect(translate).not.toHaveBeenCalled()
  })
})

describe("input translation when Built-in AI refuses", () => {
  beforeEach(() => {
    translate.mockReset()
    toastAddMock.mockReset()
    sendMessageMock.mockReset().mockResolvedValue(undefined)
    getUpgradePlanMock.mockReset().mockResolvedValue({ plan: "free", known: true })
    config.enableCycle = false
    sessionStorage.clear()
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: vi.fn<() => boolean>(() => true),
    })
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: vi.fn<() => void>(),
    })
  })

  afterEach(() => {
    cleanup()
    closeBuiltInAiPrompt()
    document.body.replaceChildren()
    vi.restoreAllMocks()
  })

  async function translateWithSpaces() {
    const element = textarea()
    // The selection UI draws the dialog in this frame.
    const dialog = renderHook(() => useBuiltInAiPrompt()).result
    renderHook(useInputTranslation)
    await act(async () => {
      space(element)
      space(element)
      space(element)
    })
    return dialog
  }

  it("asks to upgrade when the server refuses mid-run, instead of saying nothing", async () => {
    // The server's refusal, relayed from the background with its code still on it.
    translate.mockRejectedValue(
      Object.assign(new Error("Built-in AI quota used up"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
    )

    const dialog = await translateWithSpaces()

    await vi.waitFor(() =>
      expect(dialog.current).toEqual({
        kind: "upgrade",
        plan: "free",
        feature: "inputTranslation",
        analyticsFeature: "input_translation",
        trigger: "user",
        retry: undefined,
      }),
    )
    expect(toastAddMock).not.toHaveBeenCalled()
    expect(sendMessageMock).toHaveBeenCalledWith("trackBuiltInAiPromptEvent", {
      event: "built_in_ai_prompt_shown",
      properties: {
        feature: "input_translation",
        kind: "upgrade",
        presentation: "dialog",
        trigger: "user",
      },
    })
  })

  it("tells Ultra its pool is spent in a toast", async () => {
    getUpgradePlanMock.mockResolvedValue(null)
    translate.mockRejectedValue(
      Object.assign(new Error("Built-in AI quota used up"), { code: "HOSTED_AI_QUOTA_EXHAUSTED" }),
    )

    const dialog = await translateWithSpaces()

    await vi.waitFor(() =>
      expect(toastAddMock).toHaveBeenCalledWith({
        type: "error",
        title: "Built-in AI quota used up",
        id: "input-translation-hosted-unavailable",
      }),
    )
    expect(dialog.current).toBeNull()
  })

  it("says a Built-in AI call failed, with its request id for a report", async () => {
    const requestId = "123e4567-e89b-42d3-a456-426614174000"
    // As the background relays a failed call: tagged with the id it went out with.
    translate.mockRejectedValue(
      Object.assign(new Error("Internal server error"), { builtInAiRequestId: requestId }),
    )

    const dialog = await translateWithSpaces()

    await vi.waitFor(() => expect(toastAddMock).toHaveBeenCalledOnce())
    const toast = toastAddMock.mock.calls[0]![0]
    expect(toast).toMatchObject({
      type: "error",
      title: "translation.inputTranslationFailed",
      id: "input-translation-failed",
    })
    render(toast.description)
    expect(screen.getByText("Internal server error")).toBeInTheDocument()
    expect(screen.getByText(requestId)).toBeInTheDocument()
    expect(dialog.current).toBeNull()
  })

  it("keeps quiet about a failure that is not Built-in AI's", async () => {
    translate.mockRejectedValue(new Error("Failed to fetch"))

    const dialog = await translateWithSpaces()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(dialog.current).toBeNull()
    expect(toastAddMock).not.toHaveBeenCalled()
  })
})
