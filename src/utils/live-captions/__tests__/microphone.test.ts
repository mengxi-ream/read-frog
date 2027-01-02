import { afterEach, describe, expect, it, vi } from "vitest"
import { openMicrophone } from "../microphone"

class FakeOverconstrainedError extends Error {}
const getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<string>>()
vi.stubGlobal("OverconstrainedError", FakeOverconstrainedError)
vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } })

const askedFor = () =>
  getUserMedia.mock.calls.map(
    ([{ audio }]) => (audio as MediaTrackConstraints).echoCancellation as unknown,
  )

afterEach(() => void getUserMedia.mockReset())

describe("openMicrophone", () => {
  it("has all that the computer plays taken out where the browser can", async () => {
    getUserMedia.mockResolvedValue("stream")
    await expect(openMicrophone()).resolves.toBe("stream")
    expect(askedFor()).toEqual([{ exact: "all" }])
  })

  it("does with less in an older browser", async () => {
    getUserMedia.mockRejectedValueOnce(new FakeOverconstrainedError()).mockResolvedValue("stream")
    await expect(openMicrophone()).resolves.toBe("stream")
    expect(askedFor()).toEqual([{ exact: "all" }, true])
  })

  it("asks once where the reader refuses", async () => {
    getUserMedia.mockRejectedValue(new DOMException("no", "NotAllowedError"))
    await expect(openMicrophone()).rejects.toThrow("no")
    expect(getUserMedia).toHaveBeenCalledTimes(1)
  })
})
