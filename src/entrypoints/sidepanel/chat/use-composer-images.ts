import type { ChatImageProblem, PreparedChatImage } from "./prepare-image"
import type { ChatImageAllowance } from "@/utils/chat/image-input"
import { getBuiltInAiModelId, getHostedAiModelsFromStatus } from "@read-frog/providers"
import { useAtomValue } from "jotai"
import { useEffect, useRef, useState } from "react"
import { useHostedAiStatus } from "@/components/llm-providers/use-hosted-ai-status"
import { useResolvedAccountPlan } from "@/components/user-account-menu/shared"
import { configAtom } from "@/utils/atoms/config"
import { isHostedChatPlan } from "@/utils/chat/budget"
import { chatImageAllowance, imagesFit } from "@/utils/chat/image-input"
import { getRandomUUID } from "@/utils/crypto-polyfill"
import { createLogger } from "@/utils/logging/logger"
import { ChatImageError, prepareChatImage } from "./prepare-image"

const log = createLogger("sidepanel/chat/images")

/** An image attached to the message being written, as it is prepared. */
export type ComposerImage = { id: string; name: string } & (
  | { state: "processing" }
  | { state: "error"; problem: ChatImageProblem }
  | { state: "done"; image: PreparedChatImage; url: string }
)

export type ReadyImage = Extract<ComposerImage, { state: "done" }>

export interface ComposerImages {
  images: ComposerImage[]
  /** The images that are ready to send. One that could not be read is not sent. */
  ready: ReadyImage[]
  /** Whether an image is still being prepared: the message waits for it. */
  preparing: boolean
  add: (files: readonly File[]) => void
  remove: (id: string) => void
  /** Takes every image off, once the message is sent. */
  clear: () => void
}

/** Whether Chat's model takes images, and what one message's may come to. */
export interface ChatImageInput {
  /** Null for a model that reads none. */
  allowance: ChatImageAllowance | null
  /** The user's own provider Chat is on, whose settings can say it reads images; null on Built-in AI. */
  settingsProviderId: string | null
}

export function useChatImageInput(): ChatImageInput {
  const config = useAtomValue(configAtom)
  const providerId = config.chat.providerId
  const builtIn = getBuiltInAiModelId(providerId) !== null
  const { status } = useHostedAiStatus({ enabled: builtIn })
  const plan = useResolvedAccountPlan()
  return {
    allowance: chatImageAllowance(config, providerId, {
      models: getHostedAiModelsFromStatus(status),
      // As a turn sizes it (`readChatPlan`): a plan this build has no size for
      // counts as Free, and one not known yet as the largest.
      plan: plan ? (isHostedChatPlan(plan) ? plan : "free") : null,
    }),
    settingsProviderId: builtIn ? null : providerId,
  }
}

/**
 * Whether the images attached can go with the message: none is still being
 * prepared, and those that are ready fit one message on a model that reads them.
 */
export function imagesSendable(images: ComposerImages, input: ChatImageInput): boolean {
  if (images.preparing) return false
  if (images.ready.length === 0) return true
  return (
    input.allowance !== null &&
    imagesFit(
      images.ready.map(({ image }) => ({
        width: image.width,
        height: image.height,
        bytes: image.data.length,
      })),
      input.allowance,
    )
  )
}

/** Only the files that are images: what the user dropped or pasted may hold others. */
export function imageFilesOf(files: Iterable<File> | ArrayLike<File>): File[] {
  return Array.from(files).filter((file) => file.type.startsWith("image/"))
}

/**
 * The images a paste attaches. Office and iWork copy cells, slides and text
 * with a picture of them: when the text comes as rich text too, the picture
 * is left out and the text is pasted. Other text does not keep an image out:
 * a file manager copies a file with its name, and Firefox's Copy Image copies
 * an image with its address and HTML that is only the `<img>`.
 */
export function pastedImageFiles(clipboard: {
  files: ArrayLike<File>
  getData: (format: string) => string
}): File[] {
  const files = imageFilesOf(clipboard.files)
  if (files.length === 0 || clipboard.getData("text/plain").trim() === "") return files
  const richText =
    clipboard.getData("text/rtf").trim() !== "" || htmlShowsText(clipboard.getData("text/html"))
  return richText ? [] : files
}

function htmlShowsText(html: string): boolean {
  if (html.trim() === "") return false
  return new DOMParser().parseFromString(html, "text/html").body.textContent.trim() !== ""
}

/**
 * The images attached to the message being written. Each is prepared as it
 * comes (`prepareChatImage`), and shown by an object URL of what will be sent.
 */
export function useComposerImages(): ComposerImages {
  const [images, setImages] = useState<ComposerImage[]>([])
  /** Taken off while still being prepared: what it comes to is dropped. */
  const removed = useRef(new Set<string>())
  const urls = useRef(new Set<string>())

  useEffect(() => {
    const created = urls.current
    return () => {
      for (const url of created) URL.revokeObjectURL(url)
      created.clear()
    }
  }, [])

  const release = (image: ComposerImage | undefined) => {
    if (image?.state !== "done") return
    URL.revokeObjectURL(image.url)
    urls.current.delete(image.url)
  }

  const add = (files: readonly File[]) => {
    const added = files.map((file) => ({ id: getRandomUUID(), name: file.name, file }))
    setImages((current) => [
      ...current,
      ...added.map(({ id, name }): ComposerImage => ({ id, name, state: "processing" })),
    ])
    for (const { id, name, file } of added) {
      prepareChatImage(file).then(
        (image) => {
          if (removed.current.has(id)) return
          const url = URL.createObjectURL(new Blob([image.data], { type: image.mediaType }))
          urls.current.add(url)
          setImages((current) =>
            current.map((candidate) =>
              candidate.id === id ? { id, name, state: "done", image, url } : candidate,
            ),
          )
        },
        (error: unknown) => {
          if (!(error instanceof ChatImageError)) {
            log.warn("An image could not be prepared", { error })
          }
          const problem = error instanceof ChatImageError ? error.problem : "unreadable"
          setImages((current) =>
            current.map((candidate) =>
              candidate.id === id ? { id, name, state: "error", problem } : candidate,
            ),
          )
        },
      )
    }
  }

  const remove = (id: string) => {
    removed.current.add(id)
    release(images.find((image) => image.id === id))
    setImages((current) => current.filter((image) => image.id !== id))
  }

  const clear = () => {
    for (const image of images) {
      removed.current.add(image.id)
      release(image)
    }
    setImages([])
  }

  return {
    images,
    ready: images.filter((image): image is ReadyImage => image.state === "done"),
    preparing: images.some((image) => image.state === "processing"),
    add,
    remove,
    clear,
  }
}
