import type { FocusEvent } from "react"
import type { AiConfigHelperNotebase } from "./ai-config-helper-prompt"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { IconCheck, IconCopy, IconSparkles } from "@tabler/icons-react"
import { useStore } from "jotai"
import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/base-ui/button"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/base-ui/popover"
import { Spinner } from "@/components/ui/base-ui/spinner"
import { toastManager } from "@/components/ui/base-ui/toast"
import { configFieldsAtomMap } from "@/utils/atoms/config"
import { authClient } from "@/utils/auth/auth-client"
import { getUiLocale, i18n } from "@/utils/i18n"
import { isSupportedNotebaseColumnConfig } from "@/utils/notebase/mapping"
import { orpcClient } from "@/utils/orpc/client"
import { buildAiConfigHelperPrompt } from "./ai-config-helper-prompt"

const COPIED_FEEDBACK_MS = 1500

// The prompt lists each Notebase with its columns: more than this many, and
// the rest are left for the layout editor's own picker.
const PROMPT_NOTEBASES_MAX = 20
// How long the copy button waits for them. A request that hangs must not keep
// the prompt from being copied: it then says the Notebases could not be read.
const NOTEBASES_WAIT_MS = 4000
// How long they are taken as read, for the account they were read for.
const NOTEBASES_FRESH_MS = 30_000

/** An account's Notebases and their columns, for the prompt. */
interface NotebasesRead {
  /**
   * Whose they are: who the account said was signed in just before they were
   * asked for. Another account that signs in between the two is not seen.
   */
  userId: string
  notebases: AiConfigHelperNotebase[]
}

/** Who is signed in, as the account itself says; null signed out, or when it cannot be asked. */
async function readUserId(): Promise<string | null> {
  try {
    return (await authClient.getSession()).data?.user.id ?? null
  } catch {
    return null
  }
}

/**
 * The Notebases, with their columns, of whoever is signed in as the requests
 * arrive; null when they cannot be read. Nothing the server answers with says
 * whose they are.
 */
async function readNotebases(): Promise<AiConfigHelperNotebase[] | null> {
  try {
    const notebases = (await orpcClient.notebase.list({})).slice(0, PROMPT_NOTEBASES_MAX)
    return await Promise.all(
      notebases.map(async ({ id, name }) => {
        const schema = await orpcClient.notebase.getSchema({ id })
        return {
          id,
          name,
          columns: schema.notebaseColumns
            .filter((column) => isSupportedNotebaseColumnConfig(column.config))
            .map((column) => ({ id: column.id, name: column.name, type: column.config.type })),
        }
      }),
    )
  } catch {
    return null
  }
}

function CopyIcon({ isReading, copied }: { isReading: boolean; copied: boolean }) {
  if (isReading) return <Spinner />
  return copied ? <IconCheck /> : <IconCopy />
}

function t(key: "trigger" | "title" | "description" | "copy" | "copyFailed") {
  return i18n.t(`options.selectionToolbar.customActions.form.aiConfigHelper.${key}`)
}

// Copies a prompt the user pastes into their own chat assistant, which asks
// what they want and walks them through the settings. It is built on copy, from
// the form's current values: an edit still waiting to autosave is already in it.
//
// The Notebases in it are read ahead of the press (`prepare`), not on it: a
// browser lets a page write to the clipboard only shortly after a press, and
// Firefox and Safari refuse once some seconds of requests have passed.
//
// They are one account's, and the page may stay open while another signs in.
// So they are kept with whose they are, and a press copies them only for that
// account. Who is signed in is asked of the account whenever they are asked
// for (`read`, `button`): the page's own session hears of a change made in
// another tab only when it is shown again. The press cannot wait, so it takes
// the page's session, and copies none while the account has yet to answer.
// It asks too, for the press after it, and that ask holds none back.
function useCopyPrompt(getAction: () => SelectionToolbarCustomAction) {
  const store = useStore()
  const userId = authClient.useSession().data?.user.id
  const [copied, setCopied] = useState(false)
  const [read, setRead] = useState<NotebasesRead | null>(null)
  const [isReading, setIsReading] = useState(false)
  const readingRef = useRef(0)
  const askingRef = useRef(0)
  // The account has yet to say who is signed in, for the ask made last. Only
  // a press's own ask does not raise it (`handleCopy`).
  const isUnansweredRef = useRef(false)
  // The read started last: whose, when, and its answer once it comes.
  const startedRef = useRef<{
    userId: string
    at: number
    answer: Promise<NotebasesRead | null>
  } | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const notebases = read !== null && read.userId === userId ? read.notebases : null

  /**
   * Asks the account who is signed in. Another account's Notebases go as it
   * answers, not when this one's are in: the ones at hand, and the read kept
   * to use again. An answer that comes in after one asked for later would
   * otherwise bring them back from that read.
   */
  const askWho = async () => {
    const signedIn = await readUserId()
    setRead((kept) => (kept !== null && kept.userId !== signedIn ? null : kept))
    if (startedRef.current?.userId !== signedIn) startedRef.current = null
    return signedIn
  }

  /**
   * Asks who is signed in, and for their Notebases. Settles once they are in,
   * could not be read, or were waited for long enough.
   *
   * `freshMs`: how long the ones asked for are taken as read, for one account.
   */
  const prepare = async (freshMs: number) => {
    const asking = ++askingRef.current
    isUnansweredRef.current = true
    const waited = new Promise<null>((resolve) => setTimeout(resolve, NOTEBASES_WAIT_MS, null))
    const asked = askWho().then((signedIn) => {
      if (asking === askingRef.current) isUnansweredRef.current = false
      if (signedIn === null) return null
      const kept = startedRef.current
      if (kept?.userId === signedIn && performance.now() - kept.at < freshMs) return kept.answer
      const answer = readNotebases().then((listed) =>
        listed === null ? null : { userId: signedIn, notebases: listed },
      )
      const started = { userId: signedIn, at: performance.now(), answer }
      startedRef.current = started
      // A read that failed is not kept, so the next ask reads again. One that
      // only takes longer than it is waited for is: asked for again each time,
      // Notebases that take that long to read would never be in the prompt.
      // The next ask takes them as it takes any, for the account that says
      // it is signed in then.
      void answer.then((settled) => {
        if (settled === null && startedRef.current === started) startedRef.current = null
      })
      return answer
    })
    const answer = await Promise.race([asked, waited])
    // An earlier ask's answer, come late, is not this one's.
    if (asking !== askingRef.current) return
    isUnansweredRef.current = false
    setRead(answer)
  }

  /**
   * Reads them, whatever was read before, and says so meanwhile (`isReading`):
   * for the popover's opening, whose button waits for them. Only this read
   * takes the button away, and for no longer than its own wait. One asked for
   * through the button itself does not: the button would be gone under the
   * press, and for good once a read failed, as a browser tells a button that
   * can be pressed again of the pointer resting on it, which asks again.
   */
  const readAnew = () => {
    const reading = ++readingRef.current
    setIsReading(true)
    void prepare(0).then(() => {
      if (reading === readingRef.current) setIsReading(false)
    })
  }

  /** Asks who is signed in, and reads them unless they were for that account a moment ago. */
  const ask = () => void prepare(NOTEBASES_FRESH_MS)

  const handleCopy = async () => {
    const isUnanswered = isUnansweredRef.current
    const known = isUnanswered ? null : notebases
    // Every press asks, for the press after it. A press may be all there is:
    // a screen reader's, or one by voice, comes with no pointer before it and
    // with a focus that is not the keyboard's. It has only the page's word for
    // who is signed in, so it may carry what the page wrongly believes; the
    // next one does not.
    //
    // Its ask holds none back, though: the second press of a double click
    // comes before the account has answered, and would copy the prompt without
    // the Notebases over the one with them.
    ask()
    isUnansweredRef.current = isUnanswered
    const action = getAction()
    const prompt = buildAiConfigHelperPrompt({
      action,
      notebases: known,
      otherActionNames: store
        .get(configFieldsAtomMap.selectionToolbar)
        .customActions.filter((candidate) => candidate.id !== action.id)
        .map((candidate) => candidate.name),
      uiLocale: getUiLocale(),
      targetCode: store.get(configFieldsAtomMap.language).targetCode,
    })
    try {
      await navigator.clipboard.writeText(prompt)
    } catch {
      toastManager.add({ type: "error", title: t("copyFailed") })
      return
    }
    setCopied(true)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(setCopied, COPIED_FEEDBACK_MS, false)
  }

  return {
    copied,
    isReading,
    read: readAnew,
    /**
     * For the copy button: it asks as the pointer reaches it, and as the
     * keyboard's focus does. Not at the focus a press brings: its click
     * follows within a millisecond or two (a tap's at once), before the
     * account can answer, and the Notebases at hand would be left out. The
     * pointer's arrival has asked by then.
     */
    button: {
      onPointerEnter: ask,
      onFocus: (event: FocusEvent<HTMLButtonElement>) => {
        if (event.currentTarget.matches(":focus-visible")) ask()
      },
      onClick: () => void handleCopy(),
    },
  }
}

interface CopyPromptProps {
  getAction: () => SelectionToolbarCustomAction
}

/** The prompt is long, so the popover only explains it. Its Notebases are read as it opens. */
export function AiConfigHelperButton({ getAction }: CopyPromptProps) {
  const { copied, isReading, read, button } = useCopyPrompt(getAction)

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) read()
      }}
    >
      <PopoverTrigger render={<Button type="button" variant="outline-accent" size="xs" />}>
        <IconSparkles />
        {t("trigger")}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3">
        <PopoverHeader>
          <PopoverTitle>{t("title")}</PopoverTitle>
          <PopoverDescription>{t("description")}</PopoverDescription>
        </PopoverHeader>
        <Button type="button" size="sm" disabled={isReading} {...button}>
          <CopyIcon isReading={isReading} copied={copied} />
          {copied ? i18n.t("action.copied") : t("copy")}
        </Button>
      </PopoverContent>
    </Popover>
  )
}

/**
 * The same prompt, at the editor's foot where Chat can change the action
 * itself. With no popover to open first, its Notebases are asked for as the
 * pointer or the focus reaches the button. A press that comes before they are
 * in copies the prompt without them, which says so: it never waits on them.
 */
export function CopyPromptButton({ getAction }: CopyPromptProps) {
  const { copied, button } = useCopyPrompt(getAction)

  return (
    <Button type="button" variant="outline" size="sm" {...button}>
      {copied ? <IconCheck /> : <IconCopy />}
      {copied
        ? i18n.t("action.copied")
        : i18n.t("options.selectionToolbar.customActions.form.chat.copyPrompt")}
    </Button>
  )
}
