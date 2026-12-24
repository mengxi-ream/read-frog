// @vitest-environment jsdom
import type { PageToolsRequest } from "@read-frog/definitions"
import { afterEach, describe, expect, it } from "vitest"
import { deliverPageToolsRequest, onPageToolsRequest } from "../page-tools"

const fromPage = { source: "read-frog-page", protocolVersion: 1 } as const

const scan = (enabled?: boolean): PageToolsRequest => ({
  ...fromPage,
  type: "pageDifficultWords",
  data: { enabled },
})
const marks: PageToolsRequest = { ...fromPage, type: "pageMarks", data: { marks: [] } }

afterEach(() => {
  delete window.__READ_FROG_PAGE_TOOLS__
})

describe("a page's requests between the guide script and the content runtime", () => {
  it("wait for a tool that loads after them, in the order they came", () => {
    const seen: PageToolsRequest[] = []
    deliverPageToolsRequest(scan())
    deliverPageToolsRequest(marks)
    deliverPageToolsRequest(scan(true))

    onPageToolsRequest("pageDifficultWords", (request) => seen.push(request))

    expect(seen).toEqual([scan(), scan(true)])
    deliverPageToolsRequest(scan(false))
    expect(seen.at(-1)).toEqual(scan(false))
    // The other tool's is still there for it.
    onPageToolsRequest("pageMarks", (request) => seen.push(request))
    expect(seen.at(-1)).toEqual(marks)
  })

  it("reach a tool that was there first, and wait again once it is gone", () => {
    const seen: PageToolsRequest[] = []
    const stop = onPageToolsRequest("pageMarks", (request) => seen.push(request))
    deliverPageToolsRequest(marks)
    expect(seen).toHaveLength(1)

    stop()
    deliverPageToolsRequest(marks)
    expect(seen).toHaveLength(1)
    onPageToolsRequest("pageMarks", (request) => seen.push(request))
    expect(seen).toHaveLength(2)
  })
})
