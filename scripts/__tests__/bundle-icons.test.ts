import { describe, expect, it } from "vitest"
import { BUNDLED_ICON_SETS } from "@/utils/iconify/bundled-icons.generated"
import { bundledNames, collectIconNames } from "../bundle-icons"

describe("bundled icons", () => {
  it("ship every icon the code names, and nothing else (run `pnpm icons:bundle` to fix)", () => {
    const named = collectIconNames()

    expect(bundledNames(BUNDLED_ICON_SETS, new Set(named))).toEqual(named)
  })

  it("don't count the icon an alias brings along, unless the code names it too", () => {
    // What api.iconify.design sends for tabler.json?icons=2fa,book-2
    const set = {
      prefix: "tabler",
      icons: { "auth-2fa": {}, "book-2": {} },
      aliases: { "2fa": { parent: "auth-2fa" } },
    }

    expect(bundledNames([set], new Set(["tabler:2fa", "tabler:book-2"]))).toEqual([
      "tabler:2fa",
      "tabler:book-2",
    ])
    expect(
      bundledNames([set], new Set(["tabler:2fa", "tabler:auth-2fa", "tabler:book-2"])),
    ).toEqual(["tabler:2fa", "tabler:auth-2fa", "tabler:book-2"])
  })
})
