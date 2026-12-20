// @vitest-environment jsdom
import type { PanelHost, PanelTarget } from "../types"
import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { PanelHostContext } from "../context"
import { usePageSelection, usePanelReady, useRequestedTool } from "../hooks"

const tab: PanelTarget = { kind: "tab", tabId: 7, windowId: 3 }

/** A host that notes what the panel asks of it, in order. */
function recordingHost(calls: string[]): PanelHost {
  const stop = () => () => {}
  return {
    kind: "page",
    target: { get: () => tab, subscribe: stop },
    readSide: async () => "right",
    watchActivePage: stop,
    readPageState: async () => ({ readable: true, selection: "", highlights: [] }),
    conversationStore: () => ({ read: async () => null, keep: async () => {}, watch: stop }),
    watchRequestedTools: () => {
      calls.push("watchRequestedTools")
      return () => {}
    },
    watchPageSelection: () => {
      calls.push("watchPageSelection")
      return () => {}
    },
    watchMenuReadAloud: stop,
    ready: () => calls.push("ready"),
    requestSiteAccess: null,
    close: () => {},
  }
}

function Tool() {
  usePageSelection(tab, () => {})
  return null
}

function App() {
  useRequestedTool(tab, () => {})
  usePanelReady(tab)
  return <Tool />
}

describe("the panel's hooks", () => {
  it("say the panel is ready once its tools and the app watch what they are handed", () => {
    const calls: string[] = []

    render(
      <PanelHostContext value={recordingHost(calls)}>
        <App />
      </PanelHostContext>,
    )

    expect(calls).toEqual(["watchPageSelection", "watchRequestedTools", "ready"])
  })
})
