import { BUILT_IN_ACTION_IDS } from "@/utils/constants/custom-action"
import { SELECTION_TOOLBAR_FEATURE_IDS } from "@/utils/constants/selection"

// Only the constants modules: the config schema applies this, so it must not
// pull in the action definitions.

interface SelectionToolbarLists {
  customActions: readonly { id: string }[]
  order?: readonly string[]
  unpinned?: readonly string[]
}

// The selection toolbar's `order` and `unpinned` in step with the items it
// has: its own translate and speak buttons, the built-in actions and the
// custom actions. `order` names every item exactly once: the saved ones in
// their saved order, then any it does not name yet (an action added since) in
// the default order — translate and speak, the built-in actions, the custom
// actions as listed. Ids no item has (an action deleted since) and repeats
// are dropped, from `unpinned` too.
//
// But a built-in action the order does not name goes right after the item
// before it in the default order: an order that another of the user's
// browsers wrote on an older build never names a newer built-in action, which
// would end behind the user's own actions each time such an order landed here.
//
// The config schema applies it on every parse, so every reader gets both
// lists in step and every write stores them that way: code that adds or
// deletes an action touches them only to give it a place of its own.
export function normalizeSelectionToolbarLists<T extends SelectionToolbarLists>(
  selectionToolbar: T,
): T & { order: string[]; unpinned: string[] } {
  const itemIds = [
    ...new Set<string>([
      ...SELECTION_TOOLBAR_FEATURE_IDS,
      ...BUILT_IN_ACTION_IDS,
      ...selectionToolbar.customActions.map((action) => action.id),
    ]),
  ]
  const exists = new Set(itemIds)
  const order = [...new Set(selectionToolbar.order ?? [])].filter((id) => exists.has(id))
  const builtInIds: readonly string[] = BUILT_IN_ACTION_IDS
  for (const id of itemIds) {
    if (order.includes(id)) continue
    // In the list by now: the items are taken in the default order.
    const before = builtInIds.includes(id) ? itemIds[itemIds.indexOf(id) - 1] : undefined
    if (before === undefined) order.push(id)
    else order.splice(order.indexOf(before) + 1, 0, id)
  }
  return {
    ...selectionToolbar,
    order,
    unpinned: [...new Set(selectionToolbar.unpinned ?? [])].filter((id) => exists.has(id)),
  }
}
