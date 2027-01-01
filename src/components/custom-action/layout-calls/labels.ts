import type { LayoutCall } from "@read-frog/layout-engine/contract"
import type { LayoutCallLabel, LayoutCallTrigger } from "@read-frog/layout-engine/dom"
import type { SaveDestination } from "@/types/config/connected-apps"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import type { ConnectedAppStates } from "@/utils/connected-apps/action-settings"
import { getSaveDestinationIconUrl } from "@/components/connected-app-icon"
import { getEffectiveSaveDestination } from "@/utils/connected-apps/action-settings"
import { i18n } from "@/utils/i18n"
import { textArg } from "@/utils/layout-calls/args"
import { sanitizeCustomActionNotebaseConnection } from "@/utils/notebase/connection"
import { countNotes } from "./writes"

// What a card's layout leaves to Read Frog: a trigger without content of its
// own gets the icon of where its write goes and words for where it stands.
// The engine draws the state's own icon (a spinner, a check) in the idle one's
// place.

export interface LayoutCallLabelDeps {
  findAction: (id: string) => SelectionToolbarCustomAction | null
  /** Which apps are connected, for where an action saves by default. */
  connected: ConnectedAppStates
  /** A Notebase's name by its id, when the reader's list of them has it. */
  notebaseName: (id: string) => string | undefined
}

/** Where a write goes, and the name of the place when there is one to show. */
export interface LayoutCallPlace {
  destination: SaveDestination
  name?: string
}

export function getLayoutCallPlace(call: LayoutCall, deps: LayoutCallLabelDeps): LayoutCallPlace {
  if (call.name === "anki.add") return { destination: "anki" }
  if (call.name === "maimemo.add") return { destination: "maimemo" }
  if (call.name !== "action.save") {
    const notebaseId = textArg(call.args.notebase)
    return {
      destination: "notebase",
      ...(notebaseId !== undefined && { name: deps.notebaseName(notebaseId) }),
    }
  }
  const action = deps.findAction(textArg(call.args.action) ?? "")
  if (!action) return { destination: "notebase" }
  const { to } = call.args
  const destination =
    to === "notebase" || to === "anki" || to === "maimemo"
      ? to
      : getEffectiveSaveDestination(deps.connected, action)
  if (destination !== "notebase") return { destination }
  const connection = sanitizeCustomActionNotebaseConnection(
    action.notebaseConnection,
    action.outputSchema,
  )
  return { destination, name: connection?.notebaseNameSnapshot }
}

function placeText({ destination, name }: LayoutCallPlace): string {
  return destination === "notebase" && name
    ? i18n.t("layoutCalls.namedPlace", [name])
    : i18n.t(`connectedApps.names.${destination}`)
}

const CJK = "[\\u3040-\\u30ff\\u4e00-\\u9fff]"
const LATIN_BESIDE_CJK = new RegExp(`(${CJK})(?=[A-Za-z])|([A-Za-z])(?=${CJK})`, "g")

/**
 * An app's Latin name amid Chinese or Japanese words, set off by a space, as
 * the interface writes it elsewhere ("保存到 Anki"). A message takes the name
 * as it is, so the space cannot be part of either.
 */
function setOffLatin(text: string): string {
  return text.replace(LATIN_BESIDE_CJK, "$1$2 ")
}

export function getLayoutCallLabel(
  trigger: LayoutCallTrigger,
  deps: LayoutCallLabelDeps,
): LayoutCallLabel | null {
  const [call] = trigger.group
  if (!call) return null
  const place = getLayoutCallPlace(call, deps)
  const icon = getSaveDestinationIconUrl(place.destination)

  if (trigger.kind === "all") {
    const written = i18n.t(trigger.picked ? "layoutCalls.savePickedTo" : "layoutCalls.saveAllTo", [
      placeText(place),
    ])
    // A Notebase's name is the reader's own text, shown as they wrote it.
    const to = place.destination === "notebase" ? written : setOffLatin(written)
    const count = countNotes(trigger.calls, deps.findAction)
    return { icon, text: count > 0 ? i18n.t("layoutCalls.withCount", [to, String(count)]) : to }
  }
  switch (trigger.state) {
    case "busy":
      return { icon, text: i18n.t("action.saveToNotebaseSaving") }
    case "done":
      return { icon, text: i18n.t("layoutCalls.saved") }
    case "error":
      return { icon, text: i18n.t("connectedApps.toast.retry") }
    default:
      return { icon, text: i18n.t("layoutCalls.save") }
  }
}
