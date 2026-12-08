import type { SiteRule } from "@/types/config/site-rules"
import { describe, expect, it } from "vitest"
import { mergeUserRules } from "../merge-user-rules"

const github: SiteRule = { id: "github", matches: "github.com", excludeSelectors: [".file"] }
const news: SiteRule = { id: "news", matches: "news.example.com", minWords: 3 }
const docs: SiteRule = { id: "docs", matches: "docs.example.com" }

describe("mergeUserRules", () => {
  it("writes the edited rules as they are when nothing changed meanwhile", () => {
    const base = [github, news]
    const edited: SiteRule[] = [
      { matches: "news.example.com", id: "news" },
      docs,
      { ...github, enabled: false },
    ]

    const merged = mergeUserRules(base, edited, base)

    expect(merged).toEqual(edited)
    // The text after the save is the text the user saved: the same order of rules and of keys.
    expect(JSON.stringify(merged)).toBe(JSON.stringify(edited))
  })

  it("keeps a rule that came meanwhile, at the end", () => {
    const edited = [{ ...github, enabled: false }]

    expect(mergeUserRules([github], edited, [github, docs])).toEqual([...edited, docs])
    expect(mergeUserRules([github], edited, [docs, github])).toEqual([...edited, docs])
  })

  it("takes the current version of a rule the user left as it was", () => {
    const githubNow: SiteRule = { id: "github", matches: "*.github.com" }
    const edited = [github, { ...news, minWords: 5 }]

    expect(mergeUserRules([github, news], edited, [githubNow, news])).toEqual([
      githubNow,
      { ...news, minWords: 5 },
    ])
  })

  it("leaves deleted a rule deleted meanwhile that the user left as it was", () => {
    const edited = [github, { ...news, minWords: 5 }]

    expect(mergeUserRules([github, news], edited, [news])).toEqual([{ ...news, minWords: 5 }])
  })

  it("keeps a rule deleted meanwhile that the user changed", () => {
    const edited = [{ ...github, enabled: false }, news]

    expect(mergeUserRules([github, news], edited, [news])).toEqual(edited)
  })

  it("deletes a rule the user deleted", () => {
    expect(mergeUserRules([github, news], [news], [github, news])).toEqual([news])
    expect(mergeUserRules([github, news], [news], [news])).toEqual([news])
  })

  it("keeps a rule the user deleted that changed meanwhile", () => {
    const githubNow: SiteRule = { ...github, matches: "*.github.com" }

    expect(mergeUserRules([github, news], [news], [githubNow, news])).toEqual([news, githubNow])
  })

  it("merges a rule both changed by key", () => {
    const base: SiteRule = { ...github, minWords: 3, enabled: true }
    // The user changed `matches`, took out `minWords` and added `description`.
    const edited: SiteRule = {
      id: "github",
      description: "GitHub",
      matches: "*.github.com",
      excludeSelectors: [".file"],
      enabled: true,
    }
    // Meanwhile `excludeSelectors` changed, `enabled` went and `minCharacters` came.
    const current: SiteRule = {
      id: "github",
      matches: "github.com",
      excludeSelectors: [".blob"],
      minWords: 3,
      minCharacters: 10,
    }

    expect(mergeUserRules([base], [edited], [current])).toEqual([
      {
        id: "github",
        description: "GitHub",
        matches: "*.github.com",
        excludeSelectors: [".blob"],
        minCharacters: 10,
      },
    ])
  })

  it("takes the user's value of a key both changed", () => {
    const edited: SiteRule[] = [{ ...news, minWords: 5 }]
    const current: SiteRule[] = [{ ...news, minWords: 8 }]

    expect(mergeUserRules([news], edited, current)).toEqual(edited)
  })

  it("merges by key a rule the user added with one of its id that came meanwhile", () => {
    const mine: SiteRule = { id: "docs", matches: "docs.example.org", enabled: false }

    expect(mergeUserRules([github], [github, mine], [github, { ...docs, minWords: 2 }])).toEqual([
      github,
      { id: "docs", matches: "docs.example.org", enabled: false, minWords: 2 },
    ])
  })

  it("is the current rules when the text has no edits", () => {
    const current: SiteRule[] = [{ ...github, enabled: false }, docs]

    expect(mergeUserRules([github, news], [github, news], current)).toEqual(current)
  })
})
