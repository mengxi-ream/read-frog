// @vitest-environment jsdom
import type { Config } from "@/types/config/config"
import type { SiteRule } from "@/types/config/site-rules"
import { act, fireEvent, render, screen } from "@testing-library/react"
import { createStore, Provider } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import { UserRulesEditor } from "../user-rules-editor"

vi.mock("@/components/ui/json-code-editor", () => ({
  JSONCodeEditor: (props: {
    value?: string
    onChange?: (value: string) => void
    "aria-label"?: string
  }) => (
    <textarea
      aria-label={props["aria-label"]}
      value={props.value}
      onChange={(event) => props.onChange?.(event.target.value)}
    />
  ),
}))

function cloneConfig(config: Config): Config {
  return JSON.parse(JSON.stringify(config)) as Config
}

async function renderEditor(userRules: SiteRule[] = []) {
  const config = cloneConfig(DEFAULT_CONFIG)
  config.siteRules.userRules = userRules
  // The atom reads the stored config once the editor mounts. Rules that differ from the
  // atom's would reach the editor as a change from elsewhere.
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, config)
  const store = createStore()
  store.set(configAtom, config)

  render(
    <Provider store={store}>
      <UserRulesEditor />
    </Provider>,
  )

  return store
}

async function advanceDebounce() {
  await act(async () => {
    vi.advanceTimersByTime(500)
    await Promise.resolve()
  })
}

/** The rules change outside the editor, as when another device's change lands. */
async function changeRulesElsewhere(store: ReturnType<typeof createStore>, userRules: SiteRule[]) {
  const config = store.get(configAtom)
  const next = { ...config, siteRules: { ...config.siteRules, userRules } }
  await storage.setItem(`local:${CONFIG_STORAGE_KEY}`, next)
  act(() => store.set(configAtom, next))
}

function type(text: string) {
  fireEvent.change(screen.getByLabelText("site-rules-user-rules-editor"), {
    target: { value: text },
  })
}

async function save() {
  await advanceDebounce()
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "options.siteRules.userRules.saveButton" }))
    await Promise.resolve()
  })
}

async function typeAndSave(rules: SiteRule[]) {
  type(JSON.stringify(rules, null, 2))
  await save()
}

describe("userRulesEditor", () => {
  beforeEach(() => {
    fakeBrowser.reset()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it("shows validation issues and disables save for invalid JSON", async () => {
    await renderEditor()

    fireEvent.change(screen.getByLabelText("site-rules-user-rules-editor"), {
      target: { value: "{" },
    })

    await advanceDebounce()

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("options.siteRules.userRules.validation.syntaxError")
    expect(alert.querySelector("code")).toHaveTextContent("rules")
    expect(
      screen.getByRole("button", { name: "options.siteRules.userRules.saveButton" }),
    ).toBeDisabled()
  })

  it("shows schema issues with formatted paths", async () => {
    await renderEditor()

    fireEvent.change(screen.getByLabelText("site-rules-user-rules-editor"), {
      target: {
        value: JSON.stringify([
          { id: "ok", matches: "example.com" },
          { id: "bad", matches: 42 },
        ]),
      },
    })

    await advanceDebounce()

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("options.siteRules.userRules.validation.schemaErrors")
    expect(alert.querySelector("code")).toHaveTextContent("rules[1].matches")
    expect(
      screen.getByRole("button", { name: "options.siteRules.userRules.saveButton" }),
    ).toBeDisabled()
  })

  it("persists parsed rules to the store on save", async () => {
    const store = await renderEditor()
    const rules = [{ id: "my-rule", matches: "example.com" }]

    fireEvent.change(screen.getByLabelText("site-rules-user-rules-editor"), {
      target: { value: JSON.stringify(rules) },
    })

    await advanceDebounce()

    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    const saveButton = screen.getByRole("button", {
      name: "options.siteRules.userRules.saveButton",
    })
    expect(saveButton).toBeEnabled()

    await act(async () => {
      fireEvent.click(saveButton)
      await Promise.resolve()
    })

    expect(store.get(configAtom).siteRules.userRules).toEqual(rules)
    expect(store.get(configAtom).siteRules.disabledBuiltInRules).toEqual([])
    expect(
      screen.getByRole("button", { name: "options.siteRules.userRules.savedButton" }),
    ).toBeDisabled()
  })

  it("saves pasted legacy selector fields using canonical names", async () => {
    const store = await renderEditor()
    const legacyRules = [
      {
        id: "legacy",
        matches: "example.com",
        forceBlockSelectors: [".block"],
        forceInlineSelectors: [".inline"],
      },
    ]
    const canonicalRules = [
      {
        id: "legacy",
        matches: "example.com",
        forceBlockNodeSelectors: [".block"],
        forceBlockStyleSelectors: [".block"],
        forceInlineStyleSelectors: [".inline"],
      },
    ]
    const editor = screen.getByLabelText("site-rules-user-rules-editor")

    fireEvent.change(editor, {
      target: { value: JSON.stringify(legacyRules) },
    })

    await advanceDebounce()

    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    const saveButton = screen.getByRole("button", {
      name: "options.siteRules.userRules.saveButton",
    })
    expect(saveButton).toBeEnabled()

    await act(async () => {
      fireEvent.click(saveButton)
      await Promise.resolve()
    })

    expect(store.get(configAtom).siteRules.userRules).toEqual(canonicalRules)
    expect(editor).toHaveValue(JSON.stringify(canonicalRules, null, 2))
    expect(editor).not.toHaveValue(expect.stringContaining("forceBlockSelectors"))
    expect(editor).not.toHaveValue(expect.stringContaining("forceInlineSelectors"))
  })

  describe("when the rules change elsewhere", () => {
    const github: SiteRule = { id: "github", matches: "github.com" }
    const news: SiteRule = { id: "news", matches: "news.example.com" }
    const docs: SiteRule = { id: "docs", matches: "docs.example.com" }

    it("keeps a rule that came while the text had unsaved edits", async () => {
      const store = await renderEditor([github])
      const editor = screen.getByLabelText("site-rules-user-rules-editor")
      const edited = [{ ...github, minWords: 5 }]
      const unsaved = JSON.stringify(edited, null, 2)

      type(unsaved)
      await changeRulesElsewhere(store, [github, docs])
      expect(editor).toHaveValue(unsaved)
      await save()

      expect(store.get(configAtom).siteRules.userRules).toEqual([...edited, docs])
      expect(editor).toHaveValue(JSON.stringify([...edited, docs], null, 2))
      expect(
        screen.getByRole("button", { name: "options.siteRules.userRules.savedButton" }),
      ).toBeDisabled()
    })

    it("does not take back a change to a rule the user left as it was", async () => {
      const store = await renderEditor([github, news])
      const githubNow: SiteRule = { id: "github", matches: "*.github.com" }
      const edited = [github, { ...news, minWords: 5 }]

      type(JSON.stringify(edited, null, 2))
      await changeRulesElsewhere(store, [githubNow, news])
      await save()

      expect(store.get(configAtom).siteRules.userRules).toEqual([
        githubNow,
        { ...news, minWords: 5 },
      ])
    })

    it("counts the edits from the rules the text last followed", async () => {
      const store = await renderEditor([github])
      const editor = screen.getByLabelText("site-rules-user-rules-editor")

      // No unsaved edits: the text follows, and a rule taken out of it after that is deleted.
      await changeRulesElsewhere(store, [github, docs])
      expect(editor).toHaveValue(JSON.stringify([github, docs], null, 2))
      await typeAndSave([github])
      expect(store.get(configAtom).siteRules.userRules).toEqual([github])

      // So is a rule this editor saved, taken out again.
      await typeAndSave([github, news])
      expect(store.get(configAtom).siteRules.userRules).toEqual([github, news])
      await typeAndSave([github])
      expect(store.get(configAtom).siteRules.userRules).toEqual([github])
    })

    it("counts the edits from the saved rules when the save had nothing to write", async () => {
      const store = await renderEditor([github])
      const editor = screen.getByLabelText("site-rules-user-rules-editor")

      // Edited in its spacing only, so the save writes the rules as they are by then.
      type(JSON.stringify([github]))
      await changeRulesElsewhere(store, [github, docs])
      await save()
      expect(store.get(configAtom).siteRules.userRules).toEqual([github, docs])
      expect(editor).toHaveValue(JSON.stringify([github, docs], null, 2))

      await typeAndSave([github])
      expect(store.get(configAtom).siteRules.userRules).toEqual([github])
    })
  })
})
