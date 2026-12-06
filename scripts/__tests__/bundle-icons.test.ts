import { describe, expect, it } from "vitest"
import { BUNDLED_ICON_SETS } from "@/utils/iconify/bundled-icons.generated"
import { collectIconNames } from "../bundle-icons"

describe("bundled icons", () => {
  it("ship every icon the code names, and nothing else (run `pnpm icons:bundle` to fix)", () => {
    const bundled = BUNDLED_ICON_SETS.flatMap((set) =>
      [...Object.keys(set.icons), ...Object.keys(set.aliases ?? {})].map(
        (name) => `${set.prefix}:${name}`,
      ),
    ).sort()

    expect(bundled).toEqual(collectIconNames())
  })
})
