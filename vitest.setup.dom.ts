import { Blob as NodeBlob } from "node:buffer"
import { readFileSync } from "node:fs"
import { afterAll, expect, inject } from "vitest"
import { builtinEnvironments, populateGlobal } from "vitest/runtime"

// Vitest builds a worker's jsdom once, so without isolation its files would share one
// window. Each file gets its own here, which costs far less than a new worker.

declare module "vitest" {
  interface ProvidedContext {
    jsdomOptions: { url: string }
  }
}

const WORKER_WINDOW_KEYS = Symbol.for("read-frog.worker-window-keys")
const NODE_GLOBALS = Symbol.for("read-frog.node-globals")
const worker = globalThis as {
  [WORKER_WINDOW_KEYS]?: string[]
  [NODE_GLOBALS]?: Record<string, unknown>
  jsdom?: { window: object }
}

/** The globals that read from `window`, itself or bound to it. */
function globalsOf(window: object): string[] {
  return Object.getOwnPropertyNames(window).filter((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    if (descriptor === undefined || !("get" in descriptor)) return false
    const value: unknown = Reflect.get(globalThis, key)
    const own: unknown = Reflect.get(window, key)
    return (
      value === own ||
      (typeof value === "function" &&
        typeof own === "function" &&
        value.name === `bound ${own.name}`)
    )
  })
}

// Read before the first window of our own goes up, while the worker's is the only one.
const workerWindowKeys = (worker[WORKER_WINDOW_KEYS] ??=
  worker.jsdom === undefined ? [] : globalsOf(worker.jsdom.window))

// Vitest's jsdom wraps whatever Request, FormData and Blob the globals hold as Node's.
// Given the worker window's wrappers instead, `instanceof Request` recurses without end.
const nodeGlobals = (worker[NODE_GLOBALS] ??= {
  Blob: NodeBlob,
  FormData: (await new Response(new URLSearchParams()).formData()).constructor,
  Request: worker.jsdom === undefined ? Request : Object.getPrototypeOf(Request),
})
const wrapped = Object.keys(nodeGlobals).map(
  (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
)
for (const [key, value] of Object.entries(nodeGlobals)) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
}

const testPath = expect.getState().testPath
const ownOptions =
  testPath === undefined
    ? undefined
    : /@vitest-environment-options\s+(\{.*\})/.exec(readFileSync(testPath, "utf8"))?.[1]

const { teardown } = await builtinEnvironments.jsdom.setup(globalThis, {
  jsdom: ownOptions === undefined ? inject("jsdomOptions") : JSON.parse(ownOptions),
})

// A second window takes a global the first one holds only if Vitest lists it by name,
// which leaves the rest (CSSStyleSheet, for one) on the worker's window. Take them all.
const { originals } =
  worker.jsdom === undefined
    ? { originals: new Map<string | symbol, PropertyDescriptor>() }
    : populateGlobal(globalThis, worker.jsdom.window, {
        bindFunctions: true,
        additionalKeys: workerWindowKeys,
      })

afterAll(async () => {
  for (const [key, descriptor] of originals) Object.defineProperty(globalThis, key, descriptor)
  const torn = teardown(globalThis)
  // The teardown deletes these, but work still queued reads them. Put back before any
  // await, or a microtask runs in between.
  Object.assign(globalThis, {
    window: globalThis,
    self: globalThis,
    top: globalThis,
    parent: globalThis,
  })
  await torn
  for (const [key, descriptor] of wrapped) {
    if (descriptor !== undefined) Object.defineProperty(globalThis, key, descriptor)
  }
})
