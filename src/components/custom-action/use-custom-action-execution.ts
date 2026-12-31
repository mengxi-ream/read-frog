import type { RefObject } from "react"
import type { SelectionToolbarInlineError } from "@/components/ui/selection-popover/inline-error"
import type { SurfaceByFeature } from "@/types/analytics"
import type { ThinkingSnapshot } from "@/types/background-stream"
import type {
  CustomActionExecutionContext,
  CustomActionExecutionRequest,
} from "@/utils/custom-action-request"
import type { CachedWebPageContext } from "@/utils/host/translate/webpage-context"
import type { PageSource } from "@/utils/page-source"
import { useEffect, useMemo, useRef, useState } from "react"
import {
  createSelectionToolbarRuntimeError,
  isAbortError,
} from "@/components/ui/selection-popover/inline-error"
import { runCustomActionExecution } from "@/utils/custom-action-execution"
import { buildCustomActionExecutionRequest } from "@/utils/custom-action-request"
import { getOrCreateWebPageContext } from "@/utils/host/translate/webpage-context"
import { givenPageContext } from "@/utils/page-source"

interface ResolvedWebPageContext {
  popoverSessionKey: number
  value: CachedWebPageContext | null
}

const FOLLOW_STREAM_BOTTOM_THRESHOLD = 8

function scrollSelectionPopoverBodyToBottom(ref: RefObject<HTMLDivElement | null>) {
  const node = ref.current
  if (!node) {
    return
  }

  // Measured before the chunk renders: a reader who scrolled up to reread
  // earlier output must not be yanked back down, and measuring after the
  // append would misread "was at the bottom" as "far from it" whenever a
  // chunk adds more height than the threshold.
  const distanceToBottom = node.scrollHeight - node.scrollTop - node.clientHeight
  if (distanceToBottom > FOLLOW_STREAM_BOTTOM_THRESHOLD) {
    return
  }

  requestAnimationFrame(() => {
    if (ref.current) {
      ref.current.scrollTop = ref.current.scrollHeight
    }
  })
}

/** The page of an open card's text: given with the request, or read from the document. */
export function useCustomActionWebPageContext(
  open: boolean,
  popoverSessionKey: number,
  page: PageSource | undefined,
) {
  const [resolvedWebPageContext, setResolvedWebPageContext] =
    useState<ResolvedWebPageContext | null>(null)
  const readsDocument = page?.kind !== "given"
  const givenContext = useMemo(
    () => (page?.kind === "given" ? givenPageContext(page) : null),
    [page],
  )

  useEffect(() => {
    if (!open || !readsDocument) {
      return undefined
    }

    let isCancelled = false

    void getOrCreateWebPageContext()
      .then((nextContext) => {
        if (!isCancelled) {
          setResolvedWebPageContext({
            popoverSessionKey,
            value: nextContext,
          })
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setResolvedWebPageContext({
            popoverSessionKey,
            value: null,
          })
        }
      })

    return () => {
      isCancelled = true
    }
  }, [open, popoverSessionKey, readsDocument])

  if (open && givenContext) {
    return givenContext
  }
  if (!open || resolvedWebPageContext?.popoverSessionKey !== popoverSessionKey) {
    return undefined
  }

  return resolvedWebPageContext.value
}

export function useCustomActionExecution({
  analyticsSurface,
  bodyRef,
  executionContext,
  open,
  popoverSessionKey,
  rerunNonce,
}: {
  analyticsSurface: SurfaceByFeature["custom_ai_action"]
  bodyRef: RefObject<HTMLDivElement | null>
  executionContext: CustomActionExecutionContext | null
  open: boolean
  popoverSessionKey: number
  rerunNonce: number
}) {
  const [isRunning, setIsRunning] = useState(false)
  const [result, setResult] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState<SelectionToolbarInlineError | null>(null)
  const [thinking, setThinking] = useState<ThinkingSnapshot | null>(null)
  const bodyRefRef = useRef(bodyRef)
  // oxlint-disable-next-line react/refs -- latest-value ref: writing it during render is what keeps callbacks in sync
  bodyRefRef.current = bodyRef
  const executionRequest = executionContext
    ? buildCustomActionExecutionRequest({
        analyticsSurface,
        executionContext,
        popoverSessionKey,
        rerunNonce,
      })
    : null
  const executionRequestRef = useRef<CustomActionExecutionRequest | null>(null)
  // oxlint-disable-next-line react/refs -- latest-value ref: writing it during render is what keeps callbacks in sync
  executionRequestRef.current = executionRequest
  const executionRequestKey = executionRequest?.key ?? null

  const resetKey = `${popoverSessionKey}:${rerunNonce}`
  const [appliedResetKey, setAppliedResetKey] = useState(resetKey)
  if (appliedResetKey !== resetKey) {
    setAppliedResetKey(resetKey)
    setIsRunning(false)
    setResult(null)
    setError(null)
    setThinking(null)
  }

  useEffect(() => {
    if (!open || !executionRequestKey) {
      return undefined
    }

    const request = executionRequestRef.current
    if (!request || request.key !== executionRequestKey) {
      return undefined
    }

    // A key that ran before runs again: its cleanup cancelled that run, as StrictMode does at mount.
    const abortController = new AbortController()
    const { signal } = abortController

    const run = async () => {
      setIsRunning(true)
      setResult(null)
      setError(null)
      setThinking({
        status: "thinking",
        text: "",
      })

      try {
        const answer = await runCustomActionExecution(request, {
          signal,
          onChunk: (partial) => {
            if (signal.aborted) {
              return
            }

            setResult(partial.output)
            setThinking(partial.thinking)
            scrollSelectionPopoverBodyToBottom(bodyRefRef.current)
          },
        })

        if (signal.aborted) {
          return
        }

        setResult(answer.output)
        setThinking(answer.thinking)
      } catch (caughtError) {
        if (signal.aborted || isAbortError(caughtError)) {
          return
        }

        setThinking((prev) => (prev?.text ? { ...prev, status: "complete" } : null))
        setError(createSelectionToolbarRuntimeError("customAction", caughtError))
      } finally {
        if (!signal.aborted) {
          setIsRunning(false)
        }
      }
    }

    void run()

    return () => {
      abortController.abort()
    }
  }, [executionRequestKey, open])

  return {
    error,
    isRunning,
    result,
    thinking,
  }
}
