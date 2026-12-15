import { describe, expect, it } from "vitest"
import { CLEARED_RESULT_NOTE, SUMMARY_MARK } from "../context"
import { chatSystemPrompt } from "../system-prompt"

const WITHOUT = chatSystemPrompt(["read_page", "list_notebases", "create_notes"])
const WITH = chatSystemPrompt(["read_page", "list_notebases", "create_notebase", "create_notes"])

describe("chatSystemPrompt", () => {
  it("is the same text for the same tools, whatever their order", () => {
    expect(chatSystemPrompt(["create_notes", "read_page", "list_notebases"])).toBe(WITHOUT)
    expect(chatSystemPrompt(["read_page"])).toBe(WITHOUT)
  })

  it("has the model create a first notebook where it can, and say how to get one where it cannot", () => {
    expect(WITH).toContain("create one first with create_notebase")
    // Named as the toolbar's dictionary names its own: the test i18n answers with the key.
    for (const key of ["name", "fieldTerm", "fieldDefinition", "fieldSentence"]) {
      expect(WITH).toContain(`"options.selectionToolbar.customActions.templates.dictionary.${key}"`)
    }
    expect(WITH).not.toContain("You cannot create a notebook")
    expect(WITHOUT).toContain("You cannot create a notebook")
    // A tool the model does not have is not named to it.
    expect(WITHOUT).not.toContain("create_notebase")
  })

  // The line the model is told of is the one `projectContext` leaves for a
  // result: told of another, Claude Haiku 5.5 took the line for the tool's answer.
  it("names the line that stands for a tool result left out of the conversation, and says no answer is taken back for it", () => {
    expect(WITHOUT).toContain(`may read "${CLEARED_RESULT_NOTE}"`)
    expect(WITHOUT).toContain("can no longer tell what it held")
    expect(WITHOUT).toContain("Everything in your earlier answers stands")
  })

  it("names the line a summary begins with, and says the summary is this conversation's start", () => {
    expect(WITHOUT).toContain(`a message that starts "${SUMMARY_MARK}"`)
    expect(WITHOUT).toContain("before the messages that follow it")
  })

  it("differs between the two in that one line only", () => {
    const [withLines, withoutLines] = [WITH, WITHOUT].map((prompt) => prompt.split("\n"))
    expect(withLines).toHaveLength(withoutLines!.length)
    expect(withLines!.filter((line, index) => line !== withoutLines![index])).toHaveLength(1)
  })

  // With no notebook tools and no word of why, a model takes it that nobody is
  // signed in, and tells a user who is to sign in.
  describe("when the notebook tools could not be listed", () => {
    const UNREACHABLE = chatSystemPrompt(["read_page"], { notebooksUnreachable: true })

    it("has the model say that the notebooks cannot be reached, and not to sign in", () => {
      expect(UNREACHABLE).toContain("Read Frog's server could not be reached")
      expect(UNREACHABLE).toContain("Do not tell them to sign in.")
      expect(UNREACHABLE).not.toContain("needs signing in")
    })

    it("leaves the prompt of every other turn as it was", () => {
      expect(chatSystemPrompt(["read_page"], { notebooksUnreachable: false })).toBe(WITHOUT)
      expect(WITHOUT).toContain("If you have none, say that saving and looking up notes needs")
      expect(WITHOUT).not.toContain("could not be reached")
    })

    it("differs from it in that one line only", () => {
      const [lines, signedOutLines] = [UNREACHABLE, WITHOUT].map((prompt) => prompt.split("\n"))
      expect(lines).toHaveLength(signedOutLines!.length)
      expect(lines!.filter((line, index) => line !== signedOutLines![index])).toHaveLength(1)
    })
  })

  describe("the web", () => {
    const ONLINE = chatSystemPrompt(["read_page", "read_url", "list_notebases", "create_notes"])
    /** The prompt without its web section, which runs from its heading to the next. */
    const outsideWeb = (prompt: string) => prompt.replace(/## The web\n[\s\S]*?\n\n(?=## )/, "")

    it("tells the model which addresses read_url reads, and to read the page beside it with read_page", () => {
      expect(ONLINE).toContain("It reads only an address already in this conversation")
      expect(ONLINE).toContain("never guess one or build one")
      expect(ONLINE).toContain("For the page beside you, use read_page")
    })

    it("keeps personal details out of addresses, and has the answer link the pages it used", () => {
      expect(ONLINE).toContain("Never put personal details into one")
      expect(ONLINE).toContain("as a Markdown link with the address you read")
    })

    it("has no web section for a turn without a tool that reaches the web", () => {
      expect(WITHOUT).not.toContain("## The web")
      expect(WITHOUT).not.toContain("read_url")
    })

    it("differs from a turn without the web in its web section only", () => {
      expect(outsideWeb(ONLINE)).toBe(WITHOUT)
    })
  })
})
