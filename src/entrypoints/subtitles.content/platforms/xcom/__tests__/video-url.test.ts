// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://x.com/home" }
import { afterEach, describe, expect, it } from "vitest"
import { getCurrentXcomVideoUrl, getXcomVideoPostUrl } from "../dom"
import { mediaViewHTML, XCOM_PAGES } from "./page-fixtures"

const PAGE_STATUS_ID = "2119833829389041896"

function goTo(path: string) {
  window.history.pushState({}, "", path)
}

function addPostWithVideo(statusPath?: string): HTMLVideoElement {
  const article = document.createElement("article")
  const link = document.createElement("a")
  link.href = `https://x.com${statusPath ?? "/an-advertiser"}`
  const player = document.createElement("div")
  player.dataset.testid = "videoComponent"
  const video = document.createElement("video")
  player.append(video)
  article.append(link, player)
  document.body.append(article)
  return video
}

afterEach(() => {
  document.body.replaceChildren()
  goTo("/home")
})

describe("getCurrentXcomVideoUrl", () => {
  it("links to the playing video's own post, which a timeline URL does not name", () => {
    addPostWithVideo("/someone/status/1234567890")

    expect(getCurrentXcomVideoUrl()).toBe("https://x.com/i/status/1234567890")
  })

  it("has no link when no video can be found", () => {
    expect(getCurrentXcomVideoUrl()).toBeNull()
  })
})

describe("getXcomVideoPostUrl", () => {
  it("links to the post holding the video", () => {
    const video = addPostWithVideo("/someone/status/1234567890")

    expect(getXcomVideoPostUrl(video)).toBe("https://x.com/i/status/1234567890")
  })

  it("never lends the page's post to a video whose post links to none, as an ad", () => {
    goTo(`/NASA/status/${PAGE_STATUS_ID}`)
    const ad = addPostWithVideo()

    expect(getCurrentXcomVideoUrl()).toBe(`https://x.com/i/status/${PAGE_STATUS_ID}`)
    expect(getXcomVideoPostUrl(ad)).toBeNull()
  })

  it.each(XCOM_PAGES)(
    "links a video in the %s page's media view, which no post holds, to the post its URL names",
    (page) => {
      goTo(`/NASA/status/${PAGE_STATUS_ID}/video/1`)
      document.body.innerHTML = mediaViewHTML(page)

      expect(getXcomVideoPostUrl(document.querySelector("video")!)).toBe(
        `https://x.com/i/status/${PAGE_STATUS_ID}`,
      )
    },
  )
})
