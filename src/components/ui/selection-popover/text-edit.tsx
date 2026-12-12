import type { ComponentProps, KeyboardEvent } from "react"
import { useLayoutEffect, useRef } from "react"
import { Textarea } from "@/components/ui/base-ui/textarea"
import { cn } from "@/utils/styles/utils"

// The parts a selection card's in-place editors share: the selected text's
// editor and the editor of a note before it is saved. What each edits and
// when it applies stay with each.

// Grows with its text up to the cap in its class, then scrolls: a word takes
// one line and a paragraph several, which `rows` cannot know.
function fitHeight(textarea: HTMLTextAreaElement) {
  textarea.style.height = "auto"
  const border = textarea.offsetHeight - textarea.clientHeight
  textarea.style.height = `${textarea.scrollHeight + border}px`
}

/** A one-line text box that grows with its text; cap its height in `className`. */
export function AutoFitTextarea({ ref, className, ...props }: ComponentProps<typeof Textarea>) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  // After every render: the value is controlled, so each change of text comes
  // with one. A resize of the card is not followed until the next render.
  useLayoutEffect(() => {
    if (textareaRef.current) fitHeight(textareaRef.current)
  })

  return (
    <Textarea
      ref={(node) => {
        textareaRef.current = node
        if (typeof ref === "function") ref(node)
        else if (ref) ref.current = node
      }}
      rows={1}
      className={cn("min-h-8 resize-none py-1.5 leading-snug", className)}
      {...props}
    />
  )
}

/** Focuses a text box with the caret after its text, where a fix usually goes. */
export function focusAtEnd(textarea: HTMLTextAreaElement | null) {
  if (!textarea) return
  textarea.focus()
  textarea.setSelectionRange(textarea.value.length, textarea.value.length)
}

/**
 * Keys for an editor's container. Enter from a text box finishes the edit
 * (`onDone`), Shift+Enter starts a new line, Escape cancels. The Enter and Escape that confirm or
 * close an input method's candidates do neither. Every key stops at the
 * editor: what is typed is the reader's text, so neither the popover (Escape
 * closes it) nor the page's shortcuts (a video player's) may act on it.
 */
export function textEditKeyHandlers({
  onDone,
  onCancel,
}: {
  onDone: () => void
  onCancel: () => void
}) {
  return {
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing || event.keyCode === 229) return

      if (event.key === "Escape") {
        event.preventDefault()
        onCancel()
        return
      }
      // From a text box only: Enter on a button presses that button.
      if (event.key === "Enter" && !event.shiftKey && event.target instanceof HTMLTextAreaElement) {
        event.preventDefault()
        onDone()
      }
    },
    onKeyUp: (event: KeyboardEvent<HTMLElement>) => event.stopPropagation(),
  }
}
