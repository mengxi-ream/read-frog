// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest"
import { browser } from "#imports"
import { MANGA_READ_PORT_NAME } from "@/utils/manga/protocol"
import { whileLetRead } from "../read-leave"

const PICTURE = "https://img.manga.example/c1/1.jpg"

let heard: { message: (answer: unknown) => void; disconnect: () => void }
const port = {
  onMessage: { addListener: (listener: (answer: unknown) => void) => (heard.message = listener) },
  onDisconnect: { addListener: (listener: () => void) => (heard.disconnect = listener) },
  postMessage: vi.fn<(message: unknown) => void>(),
  disconnect: vi.fn<() => void>(),
}

const ask = vi.fn<() => Promise<Response>>()

beforeEach(() => {
  heard = { message: () => {}, disconnect: () => {} }
  port.postMessage.mockReset()
  port.disconnect.mockReset()
  ask.mockReset().mockResolvedValue(new Response("the picture"))
  vi.spyOn(browser.runtime, "connect").mockReturnValue(port as never)
})

it("asks once the background lets it, and gives the leave back as the answer begins", async () => {
  const answered = whileLetRead(PICTURE, ask, new AbortController().signal)
  expect(browser.runtime.connect).toHaveBeenCalledWith({ name: MANGA_READ_PORT_NAME })
  expect(port.postMessage).toHaveBeenCalledWith({ url: PICTURE, page: window.location.origin })
  expect(ask).not.toHaveBeenCalled()
  heard.message(true)
  const response = await answered
  expect(port.disconnect).toHaveBeenCalledTimes(1)
  // Its file is still to come.
  expect(response!.bodyUsed).toBe(false)
})

it("gives it back when the request fails", async () => {
  ask.mockRejectedValue(new TypeError("Failed to fetch"))
  const answered = whileLetRead(PICTURE, ask, new AbortController().signal)
  heard.message(true)
  await expect(answered).rejects.toThrow("Failed to fetch")
  expect(port.disconnect).toHaveBeenCalledTimes(1)
})

it.each([
  ["the background doesn't let it", () => heard.message(false)],
  ["the background stops before it answers", () => heard.disconnect()],
  ["the wait was long enough", (gaveUp: AbortController) => gaveUp.abort()],
])("asks for nothing when %s", async (_, happens) => {
  const gaveUp = new AbortController()
  const answered = whileLetRead(PICTURE, ask, gaveUp.signal)
  happens(gaveUp)
  expect(await answered).toBeNull()
  expect(ask).not.toHaveBeenCalled()
  expect(port.disconnect).toHaveBeenCalledTimes(1)
})
