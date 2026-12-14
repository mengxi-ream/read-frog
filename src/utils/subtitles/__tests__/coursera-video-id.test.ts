import { describe, expect, it } from "vitest"
import { getCourseraVideoItemIdFromUrl } from "../video-id/coursera"

describe("getCourseraVideoItemIdFromUrl", () => {
  it("names the course and lecture a course page plays", () => {
    expect(
      getCourseraVideoItemIdFromUrl(
        "https://www.coursera.org/learn/wharton-accounting/lecture/MUaTD/1-2-2-assets-liabilities-and-stockholders-equity",
      ),
    ).toBe("wharton-accounting/MUaTD")
    expect(
      getCourseraVideoItemIdFromUrl(
        "https://www.coursera.org/learn/machine-learning/lecture/Ewa0O?t=12",
      ),
    ).toBe("machine-learning/Ewa0O")
  })

  it("identifies the side-panel video in an ungraded lab", () => {
    expect(
      getCourseraVideoItemIdFromUrl(
        "https://www.coursera.org/learn/software-testing-fundamentals-and-methodologies/ungradedLab/PVNTX/adopting-the-testing-mindset/lab",
      ),
    ).toBe("software-testing-fundamentals-and-methodologies/PVNTX")
  })

  it("identifies graded labs and programming lab workspaces", () => {
    expect(
      getCourseraVideoItemIdFromUrl("https://www.coursera.org/learn/course/gradedLab/abc/name/lab"),
    ).toBe("course/abc")
    expect(
      getCourseraVideoItemIdFromUrl(
        "https://www.coursera.org/learn/course/programming/abc/name/lab?path=%2F",
      ),
    ).toBe("course/abc")
    expect(
      getCourseraVideoItemIdFromUrl("https://www.coursera.org/learn/course/programming/abc/name"),
    ).toBeNull()
  })

  it("ignores pages without a supported video item", () => {
    expect(
      getCourseraVideoItemIdFromUrl("https://www.coursera.org/learn/course/quiz/abc"),
    ).toBeNull()
    expect(
      getCourseraVideoItemIdFromUrl("https://www.coursera.org/learn/wharton-accounting"),
    ).toBeNull()
    expect(
      getCourseraVideoItemIdFromUrl(
        "https://www.coursera.org/learn/wharton-accounting/home/module/1",
      ),
    ).toBeNull()
    expect(
      getCourseraVideoItemIdFromUrl(
        "https://www.coursera.org/learn/wharton-accounting/supplement/0PXPI/welcome",
      ),
    ).toBeNull()
    expect(getCourseraVideoItemIdFromUrl("not a url")).toBeNull()
  })
})
