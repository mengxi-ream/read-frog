// @vitest-environment jsdom

import type { Config } from "@/types/config/config"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { Provider } from "jotai"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { DEFAULT_CONFIG } from "@/utils/constants/config"
import { DisplaySection } from "../display"

const CONFIG: Config = {
  ...DEFAULT_CONFIG,
  selectionToolbar: {
    ...DEFAULT_CONFIG.selectionToolbar,
    opacity: 70,
    disabledSelectionToolbarPatterns: ["*.old.example"],
  },
}

describe("selection toolbar page sections", () => {
  beforeEach(async () => {
    fakeBrowser.reset()
    await storage.setItem("local:config", CONFIG)
  })

  it("adds a disabled site without dropping the rest of the toolbar config", async () => {
    render(
      <Provider>
        <DisplaySection />
      </Provider>,
    )
    await screen.findByText("*.old.example")

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "example.com" } })
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" })

    await waitFor(async () => {
      expect((await storage.getItem<Config>("local:config"))?.selectionToolbar).toEqual({
        ...CONFIG.selectionToolbar,
        // Stored exactly as typed: `example.com` is a pattern with a meaning of
        // its own, and the list must say what the user wrote.
        disabledSelectionToolbarPatterns: ["example.com", "*.old.example"],
      })
    })
  })
})
