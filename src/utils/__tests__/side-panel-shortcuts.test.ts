import { describe, expect, it } from "vitest"
import { SIDE_PANEL_COMMANDS } from "../constants/side-panel-commands"
import { formatHotkeyParts } from "../os"
import {
  getBrowserShortcutParts,
  parseBrowserShortcut,
  readSidePanelShortcuts,
} from "../side-panel-shortcuts"

describe("parseBrowserShortcut", () => {
  // As Chrome 158 on a Mac gives them from commands.getAll() for the manifest's
  // "Alt+Shift+S", "Ctrl+Shift+Comma" and "MacCtrl+Shift+L".
  it("reads Chrome's Mac symbols", () => {
    expect(parseBrowserShortcut("⌥⇧S", "mac").shortcut).toBe("Alt+Shift+S")
    expect(parseBrowserShortcut("⇧⌘,", "mac").shortcut).toBe("Mod+Shift+,")
    expect(parseBrowserShortcut("⌃⇧L", "mac").shortcut).toBe("Control+Shift+L")
  })

  // As Firefox gives them back on every platform, and Chrome off a Mac.
  it("reads the manifest's names, where Ctrl is Command on a Mac", () => {
    expect(parseBrowserShortcut("Alt+Shift+S", "mac").shortcut).toBe("Alt+Shift+S")
    expect(parseBrowserShortcut("Ctrl+Shift+Comma", "mac").shortcut).toBe("Mod+Shift+,")
    expect(parseBrowserShortcut("Ctrl+Shift+Comma", "windows").shortcut).toBe("Mod+Shift+,")
    expect(parseBrowserShortcut("MacCtrl+Shift+L", "mac").shortcut).toBe("Control+Shift+L")
    expect(parseBrowserShortcut("Command+Alt+Up", "mac").shortcut).toBe("Mod+Alt+ArrowUp")
    expect(parseBrowserShortcut("Alt+F5", "windows").shortcut).toBe("Alt+F5")
  })

  it("keeps the browser's text for keys it can't read", () => {
    expect(parseBrowserShortcut("Strg+Umschalt+S", "windows")).toEqual({
      shortcut: "",
      text: "Strg+Umschalt+S",
    })
    expect(parseBrowserShortcut("Alt+MediaNextTrack", "windows")).toEqual({
      shortcut: "",
      text: "Alt+MediaNextTrack",
    })
  })

  it("has nothing for a command without a key", () => {
    expect(parseBrowserShortcut("", "mac")).toEqual({ shortcut: "", text: "" })
    expect(parseBrowserShortcut(undefined, "mac")).toEqual({ shortcut: "", text: "" })
  })
})

describe("readSidePanelShortcuts", () => {
  it("picks the side panel's commands out of the extension's", () => {
    expect(
      readSidePanelShortcuts(
        [
          { name: "_execute_action", shortcut: "⌥⇧A" },
          { name: SIDE_PANEL_COMMANDS.translate, shortcut: "⌥⇧L" },
          { name: SIDE_PANEL_COMMANDS.panel, shortcut: "⌥⇧S" },
        ],
        "mac",
      ),
    ).toEqual({
      panel: { shortcut: "Alt+Shift+S", text: "⌥⇧S" },
      translate: { shortcut: "Alt+Shift+L", text: "⌥⇧L" },
    })
  })

  it("reads a command the browser left without a key as unset", () => {
    expect(
      readSidePanelShortcuts([{ name: SIDE_PANEL_COMMANDS.panel, shortcut: "" }], "mac"),
    ).toEqual({
      panel: { shortcut: "", text: "" },
      translate: { shortcut: "", text: "" },
    })
  })
})

describe("getBrowserShortcutParts", () => {
  it("makes key caps of keys it reads, one of the browser's text otherwise, none without a key", () => {
    expect(getBrowserShortcutParts({ shortcut: "Alt+Shift+S", text: "⌥⇧S" })).toEqual(
      formatHotkeyParts("Alt+Shift+S"),
    )
    expect(getBrowserShortcutParts({ shortcut: "", text: "Alt+Maj+S" })).toEqual(["Alt+Maj+S"])
    expect(getBrowserShortcutParts({ shortcut: "", text: "" })).toEqual([])
    expect(getBrowserShortcutParts(undefined)).toEqual([])
  })
})
