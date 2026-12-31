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

  it("says what a <highlights> block holds: the user's words, each saved with its sentence, and passages, which are none", () => {
    expect(WITHOUT).toContain("may also end with a <highlights> block")
    expect(WITHOUT).toContain("a machine translation wrote and may be wrong")
    expect(WITHOUT).toContain("When you save words, give each the sentence it came with.")
    expect(WITHOUT).toContain("a longer passage they marked, whole, and not one of their words")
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

  it("has the model change an AI action where it has both tools for it, and say why it can't where it has not", () => {
    const changes = chatSystemPrompt(["read_page", "read_actions", "draft_action"])
    expect(changes).toContain("make a version with draft_action")
    expect(changes).not.toContain("You cannot change one")
    for (const [on, off] of [
      ["read_actions", "draft_action"],
      ["draft_action", "read_actions"],
    ]) {
      const without = chatSystemPrompt(["read_page", on!])
      expect(without).not.toContain("make a version with draft_action")
      expect(without).toContain(`that needs ${off}, and the user turned it off`)
    }
  })

  describe("for a model that is sent images", () => {
    const READS_IMAGES = chatSystemPrompt(["read_page"], { readsImages: true })

    it("has the model answer a question about an image from the image, before reading the page", () => {
      expect(READS_IMAGES).toContain(
        "answer a question about an image from the image itself, and call read_page only for what the image does not show",
      )
    })

    it("says nothing of images to a model that is sent none", () => {
      expect(chatSystemPrompt(["read_page"], { readsImages: false })).toBe(WITHOUT)
      expect(WITHOUT).not.toMatch(/image/i)
    })

    it("leaves read_page out of it when the user turned that tool off", () => {
      const prompt = chatSystemPrompt(["list_notebases"], { readsImages: true })
      expect(prompt).toContain(
        "You see them: answer a question about an image from the image itself.",
      )
      expect(prompt).not.toContain("call read_page")
    })

    it("adds that one line only", () => {
      const lines = READS_IMAGES.split("\n")
      expect(lines.filter((line) => !WITHOUT.split("\n").includes(line))).toHaveLength(1)
      expect(lines).toHaveLength(WITHOUT.split("\n").length + 1)
    })
  })

  describe("the web", () => {
    const ONLINE = chatSystemPrompt([
      "read_page",
      "web_search",
      "read_url",
      "list_notebases",
      "create_notes",
    ])
    /** The user turned web_search off. */
    const READING = chatSystemPrompt(["read_page", "read_url", "list_notebases", "create_notes"])
    /** The prompt without its web section, which runs from its heading to the next. */
    const outsideWeb = (prompt: string) => prompt.replace(/## The web\n[\s\S]*?\n\n(?=## )/, "")

    it("tells the model which addresses read_url reads, and to read the page beside it with read_page", () => {
      expect(ONLINE).toContain("It reads only an address already in this conversation")
      expect(ONLINE).toContain("never guess one or build one")
      expect(ONLINE).toContain("For the page beside you, use read_page")
    })

    it("keeps personal details out of addresses, and has the answer link the pages it used", () => {
      expect(READING).toContain("Never put the user's personal details into one")
      expect(ONLINE).toContain("as a Markdown link with its address")
    })

    it("tells the model when to search, and that a search goes out too", () => {
      expect(ONLINE).toContain("web_search searches the web")
      expect(ONLINE).toContain("do not search for what you know well")
      expect(ONLINE).toContain("read the page with read_url")
      expect(ONLINE).toContain("A search goes to Read Frog's search service")
      expect(ONLINE).not.toContain("An address goes to its website.")
      expect(ONLINE).not.toContain("The user turned off")
    })

    // Told of a tool it does not have, a model calls it all the same, and the call fails.
    it("names a web tool the user turned off, and does not tell the model to use it", () => {
      expect(READING).toContain(
        "The user turned off web_search in Read Frog's options, on the Chat page under tool permissions: when what they ask needs it, say so in one sentence",
      )
      expect(READING).not.toContain("web_search searches the web")

      const SEARCHING = chatSystemPrompt(["read_page", "web_search"])
      expect(SEARCHING).toContain("The user turned off read_url in Read Frog's options")
      expect(SEARCHING).not.toContain("read_url reads a web page")
      expect(SEARCHING).not.toContain("read the page with read_url")
    })

    it("says the model cannot reach the web when the user turned both tools off", () => {
      expect(WITHOUT).toContain(
        "You cannot read or search the web. The user turned off web_search, read_url in Read Frog's options",
      )
      expect(WITHOUT).toContain("they can turn them back on there")
      expect(WITHOUT).not.toContain("read_url reads")
    })

    it("differs from a turn without the web in its web section only", () => {
      expect(outsideWeb(ONLINE)).toBe(outsideWeb(WITHOUT))
    })
  })

  // A tool the user turned off is not in the turn's tools. Told to call
  // read_page without it, a model calls it all the same, and the call fails.
  describe("when the user turned tools off", () => {
    const NO_PAGE = chatSystemPrompt(["list_notebases", "create_notes"])
    const NO_NOTEBOOKS = chatSystemPrompt(["read_page"], {
      notebookTools: ["list_notebases", "create_notes"],
    })

    it("has the model say it cannot read the page, and not call read_page", () => {
      expect(NO_PAGE).toContain("cannot read it: the user turned that tool off")
      expect(NO_PAGE).not.toContain("call read_page")
      expect(WITHOUT).toContain("call read_page")
    })

    it("has the model say the notebook tools are off, and not to sign in", () => {
      expect(NO_NOTEBOOKS).toContain("because the user turned them off")
      expect(NO_NOTEBOOKS).toContain("Do not tell them to sign in.")
      expect(NO_NOTEBOOKS).not.toContain("needs signing in")
    })

    it("says where to turn them back on", () => {
      for (const prompt of [NO_PAGE, NO_NOTEBOOKS]) {
        expect(prompt).toContain("on the Chat page under tool permissions")
      }
    })

    it("differs from the prompt with every tool in that one line only", () => {
      for (const prompt of [NO_PAGE, NO_NOTEBOOKS]) {
        const [lines, allLines] = [prompt, WITHOUT].map((text) => text.split("\n"))
        expect(lines).toHaveLength(allLines!.length)
        expect(lines!.filter((line, index) => line !== allLines![index])).toHaveLength(1)
      }
    })

    it("takes a server that could not be reached for why there are none, over tools turned off", () => {
      expect(
        chatSystemPrompt(["read_page"], {
          notebooksUnreachable: true,
          notebookTools: ["list_notebases", "create_notes"],
        }),
      ).toBe(chatSystemPrompt(["read_page"], { notebooksUnreachable: true }))
    })

    it("leaves the prompt as it was while every notebook tool is on", () => {
      expect(
        chatSystemPrompt(["read_page", "list_notebases", "create_notes"], {
          notebookTools: ["list_notebases", "create_notes"],
        }),
      ).toBe(WITHOUT)
    })
  })

  describe("when the user turned some notebook tools off and not others", () => {
    const ALL = [
      "list_notebases",
      "get_notebase_schema",
      "list_notes",
      "create_notebase",
      "create_notes",
      "delete_notes",
    ]
    const withOff = (...off: string[]) =>
      chatSystemPrompt(["read_page", ...ALL.filter((name) => !off.includes(name))], {
        notebookTools: ALL,
      })

    it("names the tools that are off, and where to turn them back on", () => {
      const prompt = withOff("delete_notes", "list_notes")
      expect(prompt).toContain(
        "The user turned off list_notes, delete_notes in Read Frog's options, on the Chat page under tool permissions",
      )
      // Saving takes neither, and is told as before.
      expect(prompt).toContain("Save to a notebook when the user asks")
      expect(prompt).toContain("create one first with create_notebase")
    })

    // A user with no notebook was told to create one first, with saving off.
    it("has the model say it cannot save, and not create a notebook to save to, when a tool saving takes is off", () => {
      for (const off of ["create_notes", "get_notebase_schema"]) {
        const prompt = withOff(off)
        expect(prompt).toContain(
          `You cannot save to a notebook: saving needs ${off}, and the user turned it off.`,
        )
        expect(prompt).not.toContain("Save to a notebook when the user asks")
        expect(prompt).not.toContain("create one first with create_notebase")
        expect(prompt).not.toContain("You cannot create a notebook")
      }
      expect(withOff("create_notes", "get_notebase_schema")).toContain(
        "saving needs get_notebase_schema, create_notes, and the user turned them off.",
      )
    })

    it("does not have the model say a notebook it cannot create can be saved to, when saving is on", () => {
      const prompt = withOff("create_notebase")
      expect(prompt).toContain("You cannot create a notebook.")
      expect(prompt).toContain("Save to a notebook when the user asks")
    })
  })
})
