import { describe, expect, it } from "vitest"
import { getSmartContextNotice, isMemberPlan } from "../notice"

const ALL_ON_LLM = [
  { featureKey: "pageTranslation", hasLLMProvider: true },
  { featureKey: "videoSubtitles", hasLLMProvider: true },
  { featureKey: "selectionTranslation", hasLLMProvider: true },
  { featureKey: "inputTranslation", hasLLMProvider: true },
]

const SOME_OFF_LLM = [
  { featureKey: "pageTranslation", hasLLMProvider: false },
  { featureKey: "videoSubtitles", hasLLMProvider: false },
  { featureKey: "selectionTranslation", hasLLMProvider: true },
  { featureKey: "inputTranslation", hasLLMProvider: true },
]

describe("isMemberPlan", () => {
  it("counts Pro and Ultra, trials included, as members", () => {
    expect(isMemberPlan({ signedIn: true, plan: "pro" })).toBe(true)
    expect(isMemberPlan({ signedIn: true, plan: "ultra" })).toBe(true)
  })

  it("counts a guest and a free account as no member", () => {
    expect(isMemberPlan({ signedIn: false, plan: null })).toBe(false)
    expect(isMemberPlan({ signedIn: false, plan: undefined })).toBe(false)
    expect(isMemberPlan({ signedIn: true, plan: "free" })).toBe(false)
  })

  it("does not know while the session or the plan is loading, or when the plan could not be read", () => {
    expect(isMemberPlan({ signedIn: undefined, plan: undefined })).toBeUndefined()
    expect(isMemberPlan({ signedIn: true, plan: undefined })).toBeUndefined()
    expect(isMemberPlan({ signedIn: true, plan: null })).toBeUndefined()
  })
})

describe("getSmartContextNotice", () => {
  it("asks a non-member to upgrade, whatever the features run on", () => {
    expect(getSmartContextNotice({ member: false, statuses: SOME_OFF_LLM })).toEqual({
      kind: "upgrade",
    })
    expect(getSmartContextNotice({ member: false, statuses: ALL_ON_LLM })).toEqual({
      kind: "upgrade",
    })
  })

  it("names a member's features that run on no LLM, in their order", () => {
    expect(getSmartContextNotice({ member: true, statuses: SOME_OFF_LLM })).toEqual({
      kind: "noLlm",
      featureKeys: ["pageTranslation", "videoSubtitles"],
    })
  })

  it("says nothing to a member whose features all run on an LLM", () => {
    expect(getSmartContextNotice({ member: true, statuses: ALL_ON_LLM })).toBeNull()
  })

  it("checks the features while it is not known whether the account is a member", () => {
    expect(getSmartContextNotice({ member: undefined, statuses: SOME_OFF_LLM })).toEqual({
      kind: "noLlm",
      featureKeys: ["pageTranslation", "videoSubtitles"],
    })
    expect(getSmartContextNotice({ member: undefined, statuses: ALL_ON_LLM })).toBeNull()
  })
})
