import { describe, expect, it } from "vitest"
import { getCourseraLectureIdFromUrl } from "../video-id/coursera"

describe("getCourseraLectureIdFromUrl", () => {
  it("names the course and lecture a course page plays", () => {
    expect(
      getCourseraLectureIdFromUrl(
        "https://www.coursera.org/learn/wharton-accounting/lecture/MUaTD/1-2-2-assets-liabilities-and-stockholders-equity",
      ),
    ).toBe("wharton-accounting/MUaTD")
    expect(
      getCourseraLectureIdFromUrl(
        "https://www.coursera.org/learn/machine-learning/lecture/Ewa0O?t=12",
      ),
    ).toBe("machine-learning/Ewa0O")
  })

  it("ignores pages that are not a lecture", () => {
    expect(
      getCourseraLectureIdFromUrl("https://www.coursera.org/learn/wharton-accounting"),
    ).toBeNull()
    expect(
      getCourseraLectureIdFromUrl(
        "https://www.coursera.org/learn/wharton-accounting/home/module/1",
      ),
    ).toBeNull()
    expect(
      getCourseraLectureIdFromUrl(
        "https://www.coursera.org/learn/wharton-accounting/supplement/0PXPI/welcome",
      ),
    ).toBeNull()
    expect(getCourseraLectureIdFromUrl("not a url")).toBeNull()
  })
})
