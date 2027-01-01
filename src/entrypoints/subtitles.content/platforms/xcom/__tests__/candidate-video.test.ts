// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://x.com/home" }
import { afterEach, describe, expect, it, vi } from "vitest"
import { XCOM_PLAYER_CONTAINER_ATTRIBUTE } from "@/utils/constants/subtitles"
import { getCurrentPrimaryXcomStatusVideo, getCurrentXcomSubtitlesVideo } from "../dom"
import { mediaViewHTML, postHTML, XCOM_PAGES } from "./page-fixtures"

const CARD_MEDIA_TESTID = "card.layoutLarge.media"
// Moving between posts in the media view rewrites the URL to `/photo/1`, even on a video.
const MEDIA_VIEW_PATH = "/NASA/status/2123820070803542306/photo/1"
// As read on x.com, the slide before the one shown sat at x = -1357.
const OFF_SCREEN_SLIDE_RECT = { left: -1357, width: 1357, height: 763 } as DOMRect

function addPostWithVideo() {
  const article = document.createElement("article")
  const link = document.createElement("a")
  link.href = "https://x.com/NASA/status/2123820070803542306"
  const player = document.createElement("div")
  player.dataset.testid = "videoComponent"
  const video = document.createElement("video")
  player.append(video)
  article.append(link, player)
  document.body.append(article)
  return { article, player, video }
}

function hideFromScreenReaders({ element, testid }: { element: HTMLElement; testid?: string }) {
  const hidden = document.createElement("div")
  hidden.setAttribute("aria-hidden", "true")
  if (testid) {
    hidden.dataset.testid = testid
  }
  element.replaceWith(hidden)
  hidden.append(element)
}

function openMediaView(html: string): HTMLVideoElement[] {
  window.history.pushState({}, "", MEDIA_VIEW_PATH)
  document.body.insertAdjacentHTML("beforeend", html)
  return Array.from(document.querySelectorAll<HTMLVideoElement>("[role='listitem'] video"))
}

// jsdom gives every element an empty box, and a video without a size is picked only when it is
// the only candidate.
function renderVideos() {
  for (const video of document.querySelectorAll("video")) {
    video.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 338 }) as DOMRect
  }
}

function placeVideo(video: HTMLVideoElement, { top, playing }: { top: number; playing: boolean }) {
  video.getBoundingClientRect = () => ({ left: 0, top, width: 517, height: 291 }) as DOMRect
  Object.defineProperty(video, "paused", { value: !playing, configurable: true })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
  window.history.pushState({}, "", "/home")
})

describe("getCurrentXcomSubtitlesVideo", () => {
  it("finds a video in a card, as a broadcast replay, though X hides card media from readers", () => {
    const { player, video } = addPostWithVideo()
    hideFromScreenReaders({ element: player, testid: CARD_MEDIA_TESTID })

    expect(getCurrentXcomSubtitlesVideo()).toBe(video)
  })

  it("skips a video under any other hidden element", () => {
    const { player } = addPostWithVideo()
    hideFromScreenReaders({ element: player })

    expect(getCurrentXcomSubtitlesVideo()).toBeNull()
  })

  it("skips a card's video while its post is hidden, as behind a dialog", () => {
    const { article, player } = addPostWithVideo()
    hideFromScreenReaders({ element: player, testid: CARD_MEDIA_TESTID })
    hideFromScreenReaders({ element: article })

    expect(getCurrentXcomSubtitlesVideo()).toBeNull()
  })
})

// jsdom has no pointer, so nothing in it is ever `:hover`.
function pointAt(target: Element) {
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector) {
    return selector === ":hover" ? this.contains(target) : this.closest(selector) === this
  })
}

// As read on x.com in an 863 px tall window, where X had played the next video since the first
// one's top was 9 px above the screen.
const NEXT_IN_VIEW_TOP = 294
const SCROLLED_AWAY_TOP = -249
const HALF_IN_VIEW_TOP = -129

describe.each(XCOM_PAGES)("the video picked on X's %s page once X plays the next one", (page) => {
  function followFirstPost({ top, playing = false }: { top: number; playing?: boolean }) {
    document.body.innerHTML = postHTML(page, "1001") + postHTML(page, "2001")
    vi.stubGlobal("innerHeight", 863)
    const [followed, next] = document.querySelectorAll("video")
    followed!.closest(".player")!.setAttribute(XCOM_PLAYER_CONTAINER_ATTRIBUTE, "true")
    placeVideo(followed!, { top, playing })
    placeVideo(next!, { top: NEXT_IN_VIEW_TOP, playing: true })
    return { followed: followed!, next: next! }
  }

  it("is the playing one when the paused one has scrolled away", () => {
    const { next } = followFirstPost({ top: SCROLLED_AWAY_TOP })

    expect(getCurrentPrimaryXcomStatusVideo()).toBe(next)
  })

  it("stays the one the reader paused while it is still on screen", () => {
    const { followed } = followFirstPost({ top: HALF_IN_VIEW_TOP })

    expect(getCurrentPrimaryXcomStatusVideo()).toBe(followed)
  })

  it("stays the one scrolled away while it plays on, as in picture-in-picture", () => {
    const { followed } = followFirstPost({ top: SCROLLED_AWAY_TOP, playing: true })

    expect(getCurrentPrimaryXcomStatusVideo()).toBe(followed)
  })

  it("stays the one scrolled away while no other plays on screen", () => {
    const { followed, next } = followFirstPost({ top: SCROLLED_AWAY_TOP })
    placeVideo(next, { top: 1374, playing: true })

    expect(getCurrentPrimaryXcomStatusVideo()).toBe(followed)
  })

  it("stays the opened post's when X plays a reply's", () => {
    window.history.pushState({}, "", "/NASA/status/1001")
    const { followed } = followFirstPost({ top: SCROLLED_AWAY_TOP })

    expect(getCurrentPrimaryXcomStatusVideo()).toBe(followed)
  })
})

describe.each(XCOM_PAGES)("the video picked on X's %s page", (page) => {
  it("is the one under the pointer, controls included, over the one followed so far", () => {
    document.body.innerHTML = postHTML(page, "1001") + postHTML(page, "2001")
    renderVideos()
    const [followed, hovered] = document.querySelectorAll(".player")
    followed!.setAttribute(XCOM_PLAYER_CONTAINER_ATTRIBUTE, "true")
    expect(getCurrentPrimaryXcomStatusVideo()).toBe(followed!.querySelector("video"))

    pointAt(hovered!.querySelector("[aria-label='Unmute']")!)

    expect(getCurrentPrimaryXcomStatusVideo()).toBe(hovered!.querySelector("video"))
  })
})

describe.each(XCOM_PAGES)("getCurrentXcomSubtitlesVideo in the %s page's media view", (page) => {
  it("finds the video the media view shows, which has no post around it", () => {
    const { article } = addPostWithVideo()
    hideFromScreenReaders({ element: article })
    const [shown] = openMediaView(mediaViewHTML(page))

    expect(getCurrentXcomSubtitlesVideo()).toBe(shown)
  })

  it("picks that video over one in the replies beside it", () => {
    const [shown] = openMediaView(mediaViewHTML(page, { reply: postHTML(page, "3001") }))
    renderVideos()

    expect(getCurrentXcomSubtitlesVideo()).toBe(shown)
  })

  it("skips the slides the media view keeps mounted off screen", () => {
    const [previous, shown] = openMediaView(mediaViewHTML(page, { slides: 2 }))
    previous!.getBoundingClientRect = () => OFF_SCREEN_SLIDE_RECT

    expect(getCurrentXcomSubtitlesVideo()).toBe(shown)
  })

  it.each(["/compose/post", "/NASA/status/2123820070803542306"])(
    "skips a video in any other dialog, as a draft's at %s",
    (path) => {
      openMediaView(mediaViewHTML(page))
      window.history.pushState({}, "", path)

      expect(getCurrentXcomSubtitlesVideo()).toBeNull()
    },
  )
})
