// @vitest-environment jsdom
import type { SubtitlesProvidersAdapter } from "../../adapter/subtitles-providers-adapter"
import { afterEach, describe, expect, it, vi } from "vitest"
import { READ_FROG_SUBTITLES_UI_HOST_ID } from "@/utils/constants/subtitles"
import { noSubtitlesPromptAtom, subtitlesStore } from "../../atoms"
import { mountSubtitlesUI, unmountSubtitlesUI } from "../mount-subtitles-ui"

vi.mock("../../ui/subtitles-container", () => ({ SubtitlesContainer: () => null }))
vi.mock("../../ui/subtitles-ui-context", () => ({
  SubtitlesProviders: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("@/utils/i18n/locale-boundary", () => ({
  LocaleBoundary: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock("../mount-subtitles-toast", () => ({ mountSubtitlesToast: () => () => {} }))

const adapter = {} as SubtitlesProvidersAdapter

function addPlayer(id: string): HTMLElement {
  const player = document.createElement("div")
  player.id = id
  document.body.appendChild(player)
  return player
}

function mount(playerId: string) {
  return mountSubtitlesUI({
    adapter,
    config: { selectors: { video: "video", playerContainer: `#${playerId}` } },
  })
}

function hosts() {
  return document.querySelectorAll(`#${READ_FROG_SUBTITLES_UI_HOST_ID}`)
}

describe("mountSubtitlesUI", () => {
  afterEach(() => {
    unmountSubtitlesUI()
    Reflect.deleteProperty(document, "fullscreenElement")
    document.body.innerHTML = ""
  })

  it("replaces a host left in the player by a dead instance of the script", async () => {
    const player = addPlayer("player")
    const staleHost = document.createElement("div")
    staleHost.id = READ_FROG_SUBTITLES_UI_HOST_ID
    const staleCleanup = vi.fn<() => void>()
    ;(staleHost as any).__reactShadowContainerCleanup = staleCleanup
    player.appendChild(staleHost)

    await mount("player")

    expect(staleCleanup).toHaveBeenCalledOnce()
    expect(staleHost.isConnected).toBe(false)
    expect(hosts()).toHaveLength(1)
    expect(hosts()[0]?.parentElement).toBe(player)
  })

  it("keeps the host it mounted when the player is the same", async () => {
    addPlayer("player")

    await mount("player")
    const host = hosts()[0]
    await mount("player")

    expect(hosts()).toHaveLength(1)
    expect(hosts()[0]).toBe(host)
  })

  it("moves to a new player", async () => {
    addPlayer("old-player")
    const newPlayer = addPlayer("new-player")

    await mount("old-player")
    const oldHost = hosts()[0]
    await mount("new-player")

    expect(oldHost?.isConnected).toBe(false)
    expect(hosts()).toHaveLength(1)
    expect(hosts()[0]?.parentElement).toBe(newPlayer)
  })

  it("goes over a phone player's controls layer, and lower while the controls show", async () => {
    const page = addPlayer("page")
    page.innerHTML = `<div id="player"></div><div id="controls"><div class="overlay"></div></div>`
    const controlsLayer = page.querySelector("#controls")!
    const isShown = () => !!page.querySelector(".overlay.fadein")

    await mountSubtitlesUI({
      adapter,
      config: {
        selectors: { video: "video", playerContainer: "#player" },
        phonePlayer: { controlsLayer: "#controls", minFontSize: 14 },
        subtitlesZIndex: 3,
        controls: { measureHeight: () => 0, checkVisibility: isShown },
      },
    })
    const host = hosts()[0] as HTMLElement
    expect(host.nextElementSibling).toBe(controlsLayer)
    expect(host.style.zIndex).toBe("3")

    // Drawn anew for the next video, not only shown and hidden.
    controlsLayer.innerHTML = `<div class="overlay fadein"></div>`
    await vi.waitFor(() => expect(host.style.zIndex).toBe("1"))
    controlsLayer.querySelector(".overlay")!.classList.remove("fadein")
    await vi.waitFor(() => expect(host.style.zIndex).toBe("3"))

    // A paused video keeps its controls up, and the prompt has a button to press.
    controlsLayer.querySelector(".overlay")!.classList.add("fadein")
    await vi.waitFor(() => expect(host.style.zIndex).toBe("1"))
    subtitlesStore.set(noSubtitlesPromptAtom, document.createElement("div"))
    expect(host.style.zIndex).toBe("3")
    subtitlesStore.set(noSubtitlesPromptAtom, null)
    expect(host.style.zIndex).toBe("1")

    // In full screen 1 would cover the controls. YouTube draws them anew on the way in and out.
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: page })
    controlsLayer.innerHTML = `<div class="overlay fadein"></div>`
    await vi.waitFor(() => expect(host.style.zIndex).toBe("0"))
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null })
    controlsLayer.innerHTML = `<div class="overlay fadein"></div>`
    await vi.waitFor(() => expect(host.style.zIndex).toBe("1"))
  })
})
