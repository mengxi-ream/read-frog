import { describe, expect, it } from "vitest"
import { isVideoPageUrl } from "../video-page-url"

describe("isVideoPageUrl", () => {
  it.each([
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube.com/live/dQw4w9WgXcQ",
    "https://www.youtube.com/embed/dQw4w9WgXcQ",
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    "https://www.netflix.com/watch/81234567?trackId=1",
    "https://www.bilibili.com/video/BV1GJ411x7h7/?p=2",
    "https://www.udemy.com/course/react/learn/lecture/123456",
    "https://www.coursera.org/learn/machine-learning/lecture/abc12/welcome",
  ])("is a video page: %s", (url) => {
    expect(isVideoPageUrl(url)).toBe(true)
  })

  it.each([
    // The platform's other pages.
    "https://www.youtube.com/",
    "https://www.youtube.com/results?search_query=frogs",
    "https://www.youtube.com/@channel",
    "https://www.netflix.com/browse",
    "https://www.bilibili.com/",
    "https://www.udemy.com/course/react/",
    // A lab has the same address with and without a video in it.
    "https://www.coursera.org/learn/machine-learning/ungradedLab/abc12/lab",
    // The address cannot say: an X post may have no video; edX and Prime Video name theirs in the page.
    "https://x.com/frog/status/1234567890",
    "https://courses.edx.org/courses/course-v1:x+y+z/courseware/a/b/",
    "https://www.primevideo.com/detail/0ABCDEF/",
    // Not a video site, or no address at all.
    "https://example.com/watch?v=dQw4w9WgXcQ",
    "not a url",
  ])("is not one: %s", (url) => {
    expect(isVideoPageUrl(url)).toBe(false)
  })
})
