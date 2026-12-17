// @vitest-environment jsdom

import type { ComposerImage, ComposerImages, ReadyImage } from "../use-composer-images"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { ChatComposer } from "../chat-composer"

vi.mock("@/components/llm-providers/use-feature-providers", () => ({
  useFeatureProvider: () => ({ providers: [], providerId: "p1", setProviderId: () => {} }),
}))

vi.mock("@/components/llm-providers/provider-selector", () => ({ default: () => null }))

vi.mock("@/utils/atoms/config", async () => {
  const { atom } = await import("jotai")
  const chat = atom({ providerId: "p1", webAccess: true })
  return {
    configFieldsAtomMap: {
      chat: atom(
        (get) => get(chat),
        (get, set, update: { webAccess?: boolean }) => set(chat, { ...get(chat), ...update }),
      ),
    },
  }
})

vi.mock("@/utils/i18n", () => ({
  i18n: { t: (key: string) => key },
  getUiLocale: () => "en",
}))

const page = { tabId: 7, title: "Goliath frog", url: "https://example.com/frog" }

function noImages(images: ComposerImage[] = []): ComposerImages {
  return {
    images,
    ready: images.filter((image): image is ReadyImage => image.state === "done"),
    preparing: images.some((image) => image.state === "processing"),
    add: vi.fn<(files: readonly File[]) => void>(),
    remove: vi.fn<(id: string) => void>(),
    clear: vi.fn<() => void>(),
  }
}

function renderComposer(overrides: Partial<Parameters<typeof ChatComposer>[0]> = {}) {
  const props = {
    busy: false,
    onSend: vi.fn<(text: string) => void>(),
    onStop: vi.fn<() => void>(),
    page,
    pageAttached: true,
    onPageAttachedChange: vi.fn<(attached: boolean) => void>(),
    selection: "",
    onDismissSelection: vi.fn<() => void>(),
    highlights: [],
    onDismissHighlights: vi.fn<() => void>(),
    onLeaveOutHighlight: vi.fn<(id: string) => void>(),
    images: noImages(),
    imageInput: { allowance: null, settingsProviderId: "p1" },
    onImages: vi.fn<(files: File[]) => void>(),
    imagesRefused: false,
    onDismissImagesRefused: vi.fn<() => void>(),
    ...overrides,
  }
  render(<ChatComposer {...props} />)
  return props
}

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox")

describe("ChatComposer", () => {
  it("sends on Enter, without the spaces around the message, and empties the box", () => {
    const { onSend } = renderComposer()
    fireEvent.change(input(), { target: { value: "  What is this page about?\n" } })
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).toHaveBeenCalledWith("What is this page about?")
    expect(input().value).toBe("")
  })

  it("leaves Shift+Enter to break the line, and an input method's Enter to the input method", () => {
    const { onSend } = renderComposer()
    fireEvent.change(input(), { target: { value: "你好" } })
    fireEvent.keyDown(input(), { key: "Enter", shiftKey: true })
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true })
    expect(onSend).not.toHaveBeenCalled()
    expect(input().value).toBe("你好")
  })

  it("sends nothing when there is nothing written", () => {
    const { onSend } = renderComposer()
    fireEvent.change(input(), { target: { value: "   " } })
    fireEvent.keyDown(input(), { key: "Enter" })
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.send" }))
    expect(onSend).not.toHaveBeenCalled()
  })

  it("turns the send button into stop while an answer is written, and keeps what is typed", () => {
    const { onSend, onStop } = renderComposer({ busy: true })
    fireEvent.change(input(), { target: { value: "One more thing" } })
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).not.toHaveBeenCalled()
    expect(input().value).toBe("One more thing")

    expect(screen.queryByRole("button", { name: "sidePanel.chat.send" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.stop" }))
    expect(onStop).toHaveBeenCalledOnce()
  })

  it("shows the page that goes with the message, and lets the user leave it out", () => {
    const { onPageAttachedChange } = renderComposer()
    expect(screen.getByText("Goliath frog")).toBeInTheDocument()
    expect(input()).toHaveAttribute("placeholder", "sidePanel.chat.placeholder")

    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.context.detachPage" }))
    expect(onPageAttachedChange).toHaveBeenCalledWith(false)
  })

  it("offers to attach the page again once it was left out", () => {
    const { onPageAttachedChange } = renderComposer({ pageAttached: false })
    expect(screen.queryByText("Goliath frog")).toBeNull()
    expect(input()).toHaveAttribute("placeholder", "sidePanel.chat.placeholderNoPage")

    const attach = screen.getByRole("button", { name: "sidePanel.chat.context.attachPage" })
    // The button covers the chip, so what the pointer rests on shows the page's address.
    expect(attach.closest("[title]")).toHaveAttribute("title", page.url)
    fireEvent.click(attach)
    expect(onPageAttachedChange).toHaveBeenCalledWith(true)
  })

  it("has no page to attach on a tab Chat cannot read", () => {
    renderComposer({ page: null })
    expect(screen.queryByRole("button", { name: /sidePanel\.chat\.context/ })).toBeNull()
    expect(input()).toHaveAttribute("placeholder", "sidePanel.chat.placeholderNoPage")
  })

  it("shows the selection that goes with the message, and lets the user take it off", () => {
    const { onDismissSelection } = renderComposer({ selection: "ephemeral engineering" })
    expect(screen.getByText("ephemeral engineering")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.context.detachSelection" }))
    expect(onDismissSelection).toHaveBeenCalledOnce()
  })

  it("leaves the page only its icon beside a selection, its title on hover", () => {
    const { onPageAttachedChange } = renderComposer({ selection: "ephemeral engineering" })
    const chip = screen
      .getByRole("button", { name: "sidePanel.chat.context.detachPage" })
      .closest('[data-slot="attachment"]')
    expect(chip).toHaveAttribute("title", page.url)
    expect(chip?.querySelector('[data-slot="attachment-content"]')).toHaveClass("hidden")
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.context.detachPage" }))
    expect(onPageAttachedChange).toHaveBeenCalledWith(false)
  })

  describe("the words annotated on the page", () => {
    const highlights = [
      { id: "h1", text: "aplomb", shown: "poise", sentence: "Avec un aplomb de voyageuse." },
      { id: "h2", text: "feu de paille", sentence: "Un feu de paille." },
    ]

    it("go as one chip that counts them, whose ✕ leaves them all out", () => {
      const { onDismissHighlights } = renderComposer({ highlights })
      expect(screen.getByText("sidePanel.chat.context.wordsOther")).toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", { name: "sidePanel.chat.context.detachHighlights" }),
      )
      expect(onDismissHighlights).toHaveBeenCalledOnce()
    })

    it("are listed when the chip is pressed, each with its meaning, and one can be left out", async () => {
      const { onLeaveOutHighlight, onDismissHighlights } = renderComposer({ highlights })
      fireEvent.click(
        screen.getByRole("button", { name: "sidePanel.chat.context.highlightsOther" }),
      )
      expect(await screen.findByText("sidePanel.chat.context.goesWithMessage")).toBeInTheDocument()
      expect(screen.getByText("aplomb")).toBeInTheDocument()
      expect(screen.getByText("· poise")).toBeInTheDocument()
      // Its sentence shows on hover.
      expect(screen.getByText("feu de paille").parentElement).toHaveAttribute(
        "title",
        "Un feu de paille.",
      )

      const leaveOut = screen.getAllByRole("button", {
        name: "sidePanel.chat.context.detachHighlight",
      })
      expect(leaveOut).toHaveLength(2)
      fireEvent.click(leaveOut[1]!)
      expect(onLeaveOutHighlight).toHaveBeenCalledWith("h2")
      expect(onDismissHighlights).not.toHaveBeenCalled()
    })

    it("says one word as one", () => {
      renderComposer({ highlights: highlights.slice(0, 1) })
      expect(screen.getByText("sidePanel.chat.context.wordsOne")).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "sidePanel.chat.context.highlightsOne" }),
      ).toBeInTheDocument()
    })

    it("have no chip when there are none", () => {
      renderComposer({ page: null })
      expect(screen.queryByText(/sidePanel\.chat\.context\.highlights/)).toBeNull()
    })
  })

  it("turns Chat's web access off and on again in the + menu, which stays open", async () => {
    renderComposer()
    // Off or on, nothing beside the "+" says so: only the menu does.
    expect(screen.queryByRole("button", { name: "sidePanel.chat.webAccess.label" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.plusMenu" }))
    const web = await screen.findByRole("menuitemcheckbox", {
      name: "sidePanel.chat.webAccess.label",
    })
    expect(web).toHaveAttribute("aria-checked", "true")

    fireEvent.click(web)
    expect(web).toBeInTheDocument()
    expect(web).toHaveAttribute("aria-checked", "false")
    expect(web.querySelector(".tabler-icon-world-off")).toBeTruthy()

    fireEvent.click(web)
    expect(web).toHaveAttribute("aria-checked", "true")
    expect(web.querySelector(".tabler-icon-world")).toBeTruthy()
  })
})

describe("ChatComposer with images", () => {
  const reads = {
    allowance: { bytes: 4 * 1024 * 1024, tokens: 40_000, family: "claude" as const },
    settingsProviderId: "p1",
  }
  const done = (id: string): ComposerImage => ({
    id,
    name: `${id}.png`,
    state: "done",
    url: `blob:${id}`,
    image: { data: new Uint8Array(1_000), mediaType: "image/webp", width: 800, height: 600 },
  })
  const sendButton = () => screen.getByRole("button", { name: "sidePanel.chat.send" })

  /** What a paste event's clipboardData gives: the files, and the text of each format. */
  const clipboard = (files: File[], data: Record<string, string> = {}) => ({
    files,
    getData: (format: string) => data[format] ?? "",
  })
  /** Whether the paste was left to the box: the event's default was not prevented. */
  const paste = (data: ReturnType<typeof clipboard>) =>
    fireEvent.paste(input(), { clipboardData: data })

  it("attaches the images pasted, and leaves a paste of text to the box", () => {
    const { onImages } = renderComposer({ imageInput: reads })
    const shot = new File(["x"], "shot.png", { type: "image/png" })
    const notes = new File(["x"], "notes.txt", { type: "text/plain" })
    expect(paste(clipboard([shot, notes]))).toBe(false)
    expect(onImages).toHaveBeenCalledExactlyOnceWith([shot])

    expect(paste(clipboard([notes], { "text/plain": "notes" }))).toBe(true)
    expect(onImages).toHaveBeenCalledOnce()
  })

  it("pastes the text that comes with a picture of it, as Office and iWork copy cells and slides", () => {
    const { onImages } = renderComposer({ imageInput: reads })
    const picture = new File(["x"], "image.png", { type: "image/png" })
    const cells = clipboard([picture], {
      "text/plain": "Goliath frog\t3.3 kg",
      "text/html":
        "<html><head><style>td { color: red }</style></head><body><table><tr><td>Goliath frog</td><td>3.3 kg</td></tr></table></body></html>",
    })
    const slide = clipboard([picture], {
      "text/plain": "The largest frog",
      "text/rtf": String.raw`{\rtf1\ansi The largest frog}`,
    })
    expect(paste(cells)).toBe(true)
    expect(paste(slide)).toBe(true)
    expect(onImages).not.toHaveBeenCalled()
  })

  it("attaches an image copied with only its name or address beside it", () => {
    const { onImages } = renderComposer({ imageInput: reads })
    const frog = new File(["x"], "frog.png", { type: "image/png" })
    // A file copied in a file manager.
    expect(paste(clipboard([frog], { "text/plain": "frog.png" }))).toBe(false)
    // Firefox's Copy Image.
    const copied = clipboard([frog], {
      "text/plain": "https://example.com/frog.png",
      "text/html":
        '<!--StartFragment--><img src="https://example.com/frog.png" alt="">&nbsp;<!--EndFragment-->',
    })
    expect(paste(copied)).toBe(false)
    expect(onImages).toHaveBeenCalledTimes(2)
    expect(onImages).toHaveBeenLastCalledWith([frog])
  })

  it("shows the images attached as one chip, which lists each as it is prepared and takes one off", async () => {
    const images = noImages([
      done("frog"),
      { id: "heic", name: "photo.heic", state: "error", problem: "unreadable" },
      { id: "big", name: "big.png", state: "processing" },
    ])
    renderComposer({ images, imageInput: reads })
    const chip = screen.getByRole("button", { name: "sidePanel.chat.images.countOther" })
    // One of them cannot be read: the chip says so before it is opened.
    expect(chip.closest('[data-slot="attachment"]')).toHaveAttribute("data-state", "error")
    expect(chip).toHaveAttribute("title", "frog.png, photo.heic, big.png")

    fireEvent.click(chip)
    expect(await screen.findByText("frog.png")).toBeInTheDocument()
    expect(screen.getByText("· sidePanel.chat.images.unreadable")).toBeInTheDocument()
    expect(screen.getByText("big.png")).toHaveAttribute("title", "sidePanel.chat.images.preparing")

    fireEvent.click(screen.getAllByRole("button", { name: "sidePanel.chat.images.remove" })[1]!)
    expect(images.remove).toHaveBeenCalledWith("heic")
    expect(images.clear).not.toHaveBeenCalled()
  })

  it("takes every image off with the chip's ✕", () => {
    const images = noImages([done("frog"), done("toad")])
    renderComposer({ images, imageInput: reads })
    expect(screen.getByText("sidePanel.chat.images.countOther")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.images.removeAll" }))
    expect(images.clear).toHaveBeenCalledOnce()
    expect(images.remove).not.toHaveBeenCalled()
  })

  it("waits for the images still being prepared", () => {
    const { onSend } = renderComposer({
      images: noImages([done("frog"), { id: "big", name: "big.png", state: "processing" }]),
      imageInput: reads,
    })
    fireEvent.change(input(), { target: { value: "Which frog is this?" } })
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).not.toHaveBeenCalled()
    expect(sendButton()).toHaveAttribute("aria-disabled", "true")
  })

  it("sends a message of images alone", () => {
    const { onSend } = renderComposer({ images: noImages([done("frog")]), imageInput: reads })
    expect(sendButton()).toHaveAttribute("aria-disabled", "false")
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).toHaveBeenCalledWith("")
  })

  it("says when the images are more than one message may carry, and does not send them", () => {
    const { onSend } = renderComposer({
      images: noImages([done("a"), done("b")]),
      // 638 tokens an image, as Claude counts one of 800 by 600.
      imageInput: { ...reads, allowance: { ...reads.allowance, tokens: 1_000 } },
    })
    expect(screen.getByRole("status")).toHaveTextContent("sidePanel.chat.images.tooMany")
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).not.toHaveBeenCalled()
  })

  it("says the model reads no images once they are attached, and does not send them", () => {
    const { onSend } = renderComposer({ images: noImages([done("frog")]) })
    expect(screen.getByRole("status")).toHaveTextContent("sidePanel.chat.images.unsupported")
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(onSend).not.toHaveBeenCalled()
  })

  it("says the model reads no images when some were dropped on it, until the note is closed", () => {
    const { onDismissImagesRefused } = renderComposer({ imagesRefused: true })
    expect(screen.getByRole("status")).toHaveTextContent("sidePanel.chat.images.unsupported")
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.images.close" }))
    expect(onDismissImagesRefused).toHaveBeenCalledOnce()
  })

  it("offers to choose images in the + menu, beside web access", async () => {
    renderComposer({ imageInput: reads })
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.plusMenu" }))
    expect(
      await screen.findByRole("menuitem", { name: "sidePanel.chat.images.choose" }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole("menuitemcheckbox", { name: "sidePanel.chat.webAccess.label" }),
    ).toBeInTheDocument()
    expect(screen.queryByRole("separator")).toBeNull()
  })

  it("says in the menu that the model reads no images, and where to change that", async () => {
    renderComposer()
    fireEvent.click(screen.getByRole("button", { name: "sidePanel.chat.plusMenu" }))
    expect(
      await screen.findByRole("menuitem", { name: "sidePanel.chat.images.openSettings" }),
    ).toBeInTheDocument()
    expect(screen.getByText(/sidePanel\.chat\.images\.unsupported/)).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "sidePanel.chat.images.choose" })).toBeNull()
    expect(
      screen.getByRole("menuitemcheckbox", { name: "sidePanel.chat.webAccess.label" }),
    ).toBeInTheDocument()
  })
})
