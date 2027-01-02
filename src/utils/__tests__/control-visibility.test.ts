// @vitest-environment jsdom
import { createStore } from "jotai"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fakeBrowser } from "wxt/testing/fake-browser"
import { storage } from "#imports"
import { configAtom } from "@/utils/atoms/config"
import { controlVisibilityAtoms, floatingButtonLockedAtom } from "@/utils/atoms/control-visibility"
import { CONFIG_STORAGE_KEY, DEFAULT_CONFIG } from "@/utils/constants/config"
import {
  getPhoneStart,
  readControlVisibility,
  readPhoneVisibility,
  startPhoneVisibility,
  writePhoneVisibility,
} from "../control-visibility"

const device = vi.hoisted(() => ({ isPhone: true }))
vi.mock("@/utils/side-panel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/side-panel")>()),
  isPhoneOrTabletBrowser: () => device.isPhone,
}))

const HIDDEN_IN_CONFIG = {
  ...DEFAULT_CONFIG,
  floatingButton: {
    ...DEFAULT_CONFIG.floatingButton,
    visible: false,
    disabledFloatingButtonPatterns: ["*.example.com"],
  },
}

const CONFIG_ITEM = `local:${CONFIG_STORAGE_KEY}` as const

beforeEach(async () => {
  fakeBrowser.reset()
  device.isPhone = true
  await storage.setItem(CONFIG_ITEM, DEFAULT_CONFIG)
})

async function mountedStore(config = DEFAULT_CONFIG) {
  await storage.setItem(CONFIG_ITEM, config)
  const store = createStore()
  store.set(configAtom, config)
  store.sub(controlVisibilityAtoms.floatingButton, () => {})
  const own = await readControlVisibility("floatingButton", config)
  await vi.waitFor(() => expect(store.get(controlVisibilityAtoms.floatingButton)).toEqual(own))
  return store
}

describe("what a phone hides", () => {
  it("starts from the config once, and follows it no more", async () => {
    await startPhoneVisibility(HIDDEN_IN_CONFIG)
    await startPhoneVisibility(DEFAULT_CONFIG)

    const store = await mountedStore(DEFAULT_CONFIG)

    expect(store.get(controlVisibilityAtoms.floatingButton)).toEqual({
      visible: false,
      hiddenSites: ["*.example.com"],
    })
    expect(await readControlVisibility("floatingButton", DEFAULT_CONFIG)).toMatchObject({
      visible: false,
    })
  })

  it("stays on the phone: hiding changes nothing in the config, which syncs", async () => {
    await startPhoneVisibility(DEFAULT_CONFIG)
    const store = await mountedStore()

    await store.set(controlVisibilityAtoms.floatingButton, { visible: false })
    await store.set(controlVisibilityAtoms.selectionToolbar, { hiddenSites: ["*.example.com"] })

    expect(await storage.getItem(CONFIG_ITEM)).toEqual(DEFAULT_CONFIG)
    expect(await readPhoneVisibility()).toEqual({
      floatingButton: { visible: false, hiddenSites: [] },
      selectionToolbar: { visible: true, hiddenSites: ["*.example.com"] },
      floatingButtonLocked: true,
    })
  })

  it("follows what changed while the page was kept for Back, and adds to that", async () => {
    await startPhoneVisibility(DEFAULT_CONFIG)
    // The browser tells a page it keeps of no change.
    const watch = vi.spyOn(storage, "watch").mockReturnValue(() => {})
    const store = await mountedStore()
    watch.mockRestore()
    const hideOn = async (site: string) =>
      store.set(controlVisibilityAtoms.floatingButton, ({ hiddenSites }) => ({
        hiddenSites: [...hiddenSites, site],
      }))
    const own = await readPhoneVisibility()

    await writePhoneVisibility({
      ...own!,
      floatingButton: { visible: true, hiddenSites: ["*.example.com"] },
    })
    await hideOn("*.example.org")
    expect(await readPhoneVisibility()).toMatchObject({
      floatingButton: { hiddenSites: ["*.example.com", "*.example.org"] },
    })

    await writePhoneVisibility({
      ...own!,
      floatingButton: { visible: false, hiddenSites: [] },
    })
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.waitFor(() =>
      expect(store.get(controlVisibilityAtoms.floatingButton)).toEqual({
        visible: false,
        hiddenSites: [],
      }),
    )
  })

  it("shows nothing until it is read, so what is hidden doesn't flash", async () => {
    await writePhoneVisibility({
      floatingButton: { visible: false, hiddenSites: [] },
      selectionToolbar: { visible: true, hiddenSites: [] },
      floatingButtonLocked: true,
    })
    const store = createStore()

    expect(store.get(controlVisibilityAtoms.selectionToolbar).visible).toBe(false)
    store.sub(controlVisibilityAtoms.selectionToolbar, () => {})
    await vi.waitFor(() =>
      expect(store.get(controlVisibilityAtoms.selectionToolbar).visible).toBe(true),
    )
  })
})

describe("what a computer hides", () => {
  it("is in the config, whatever a phone would keep", async () => {
    device.isPhone = false
    await startPhoneVisibility(HIDDEN_IN_CONFIG)
    expect(await readPhoneVisibility()).toBeNull()

    const store = await mountedStore()
    await store.set(controlVisibilityAtoms.floatingButton, { hiddenSites: ["*.example.com"] })

    expect(await storage.getItem(CONFIG_ITEM)).toMatchObject({
      floatingButton: { visible: true, disabledFloatingButtonPatterns: ["*.example.com"] },
    })
  })
})

describe("whether the floating button stays on screen", () => {
  const withLocked = (locked: boolean) => ({
    ...DEFAULT_CONFIG,
    floatingButton: { ...DEFAULT_CONFIG.floatingButton, locked },
  })

  it("is not what the account says on a phone, also on one that kept its answers before", async () => {
    const { floatingButton, selectionToolbar } = getPhoneStart(DEFAULT_CONFIG)
    await storage.setItem("local:phoneControlVisibility", { floatingButton, selectionToolbar })
    const store = await mountedStore(withLocked(false))

    expect(store.get(floatingButtonLockedAtom)).toBe(true)
    store.set(configAtom, withLocked(true))
    store.set(configAtom, withLocked(false))
    expect(store.get(floatingButtonLockedAtom)).toBe(true)
  })

  it("changes on a phone for that phone alone, and keeps what it hides", async () => {
    await startPhoneVisibility(HIDDEN_IN_CONFIG)
    const store = await mountedStore()

    await store.set(floatingButtonLockedAtom, false)

    expect(store.get(floatingButtonLockedAtom)).toBe(false)
    expect(await storage.getItem(CONFIG_ITEM)).toEqual(DEFAULT_CONFIG)
    expect(await readPhoneVisibility()).toEqual({
      ...getPhoneStart(HIDDEN_IN_CONFIG),
      floatingButtonLocked: false,
    })
  })

  it("is read again on a phone by a page that was kept for Back", async () => {
    await startPhoneVisibility(DEFAULT_CONFIG)
    const watch = vi.spyOn(storage, "watch").mockReturnValue(() => {})
    const store = await mountedStore()
    watch.mockRestore()

    await writePhoneVisibility({ ...getPhoneStart(DEFAULT_CONFIG), floatingButtonLocked: false })
    document.dispatchEvent(new Event("visibilitychange"))
    await vi.waitFor(() => expect(store.get(floatingButtonLockedAtom)).toBe(false))
  })

  it("is the config's on a computer, where it syncs", async () => {
    device.isPhone = false
    const store = await mountedStore(withLocked(false))
    expect(store.get(floatingButtonLockedAtom)).toBe(false)

    await store.set(floatingButtonLockedAtom, true)
    expect(await storage.getItem(CONFIG_ITEM)).toMatchObject(withLocked(true))
    expect(await readPhoneVisibility()).toBeNull()
  })
})
