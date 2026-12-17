import { describe, expect, it } from "vitest"
import { WEB_PAGE_CONTENT_CHAR_LIMIT } from "@/utils/host/translate/webpage-content"
import { givenPageContext } from "../page-source"

describe("givenPageContext", () => {
  it("cuts a long text to the length a document's is cut to", () => {
    const content = "a".repeat(WEB_PAGE_CONTENT_CHAR_LIMIT + 1)

    expect(givenPageContext({ kind: "given", title: "Notes", url: "", content })).toEqual({
      webTitle: "Notes",
      url: "",
      webContent: "a".repeat(WEB_PAGE_CONTENT_CHAR_LIMIT),
    })
  })
})
