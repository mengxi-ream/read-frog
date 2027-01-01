import type { CustomActionFunctions } from "./functions"
import type { SelectionToolbarCustomAction } from "@/types/config/selection-toolbar"
import { i18n } from "@/utils/i18n"
import { listArg, textArg } from "@/utils/layout-calls/args"
import { refusalOf } from "./writes"

// How long a preview's save pretends to take: long enough to see the trigger busy.
const PREVIEW_SAVE_MS = 600

/**
 * The functions as the options page's preview runs them: on sample data only.
 * Nothing is read from the reader's account and nothing is saved, so a layout
 * can be tried, a copied one too, without touching a Notebase. Whether its
 * Notebase or its action is the reader's is therefore not asked; a save that
 * holds nothing to save is refused as a card refuses it, since that is the
 * layout's own doing.
 *
 * `findAction`: the action a layout follows, by its id, when it can be followed.
 */
export function createPreviewFunctions(
  findAction: (id: string) => SelectionToolbarCustomAction | null,
): CustomActionFunctions {
  const pretendToSave: CustomActionFunctions["notebase.add"] = async (calls) => {
    await new Promise((resolve) => setTimeout(resolve, PREVIEW_SAVE_MS))
    return calls.map((call) => refusalOf(call, findAction) ?? { ok: true })
  }
  return {
    "vocab.profile": async (calls) => calls.map(() => ({ ok: true, value: { level: "B2" } })),
    // One of the values, as if it had been saved before: the third when there
    // are that many, so a list shows rows both with and without.
    "notebase.find": async (calls) =>
      calls.map(({ args }) => {
        // The values a card would ask about, so a list that would find nothing shows none here.
        const values = listArg(args.values)
        const value = values[Math.min(2, values.length - 1)]
        if (value === undefined) return { ok: false }
        // As a card: a note found shows something only of the column asked for.
        const show =
          textArg(args.show) === undefined ? undefined : i18n.t("layoutCalls.previewSaved")
        return { ok: true, value: [{ value, ...(show !== undefined && { show }) }] }
      }),
    "notebase.add": pretendToSave,
    "action.save": pretendToSave,
    "anki.add": pretendToSave,
    "maimemo.add": pretendToSave,
  }
}
