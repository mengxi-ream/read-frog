import { expect, it } from "vitest"
import { createLimiter } from "../limiter"

it("runs no more than its number at once, in the order they came, and goes on after a failure", async () => {
  const limit = createLimiter(2)
  const started: number[] = []
  const finish: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
  const run = (at: number) =>
    limit(async () => {
      started.push(at)
      await new Promise<void>((resolve, reject) => (finish[at] = { resolve, reject }))
      return at
    })
  const settle = async () => await new Promise((resolve) => setTimeout(resolve))

  const runs = [0, 1, 2, 3].map(run)
  expect(started).toEqual([0, 1])

  finish[0]!.reject(new Error("no"))
  // One that comes now goes behind those that wait.
  runs.push(run(4))
  await expect(runs[0]).rejects.toThrow("no")
  await settle()
  expect(started).toEqual([0, 1, 2])

  finish[1]!.resolve()
  finish[2]!.resolve()
  await settle()
  expect(started).toEqual([0, 1, 2, 3, 4])
  finish[3]!.resolve()
  finish[4]!.resolve()
  expect(await Promise.all(runs.slice(1))).toEqual([1, 2, 3, 4])
})
