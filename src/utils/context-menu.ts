import type { Config } from "@/types/config/config"
import type { FeatureTag } from "@/utils/features"
import type { ImageTranslationKind } from "@/utils/image-translation/contract"
import { getSelectionToolbarActions } from "@/utils/custom-actions"
import { isShown } from "@/utils/features"
import { i18n } from "@/utils/i18n"

export const MENU_ID_TRANSLATE = "read-frog-translate"
export const MENU_ID_SELECTION_TRANSLATE = "read-frog-selection-translate"
export const MENU_ID_SELECTION_READ_ALOUD = "read-frog-selection-read-aloud"
export const MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX = "read-frog-selection-custom-action:"

/** What the items on a picture need on in simple mode. They also go by the account. */
export const PICTURE_CONTEXT_MENU_ITEM_FEATURES = [
  "contextMenu",
  "imageTranslation",
] as const satisfies FeatureTag

/** The items Read Frog adds to the right-click menu of a picture. */
export const PICTURE_CONTEXT_MENU_ITEMS = [
  {
    id: "read-frog-picture-standard",
    kind: "standard",
    titleKey: "contextMenu.translatePictureStandard",
  },
  {
    id: "read-frog-picture-advanced",
    kind: "advanced",
    titleKey: "contextMenu.translatePictureAdvanced",
  },
] as const satisfies readonly { id: string; kind: ImageTranslationKind; titleKey: string }[]

export interface SelectionContextMenuItem {
  id: string
  /** `%s` stands for the selected text; the browser fills it in. */
  title: string
}

/** An item of a selection's right-click menu picked on `selectionText`, the menu's text for it. */
export type SelectionMenuAction =
  | { kind: "translate"; selectionText: string }
  | { kind: "readAloud"; selectionText: string }
  | { kind: "customAction"; actionId: string; selectionText: string }

/**
 * What the item picked asks for, or null for an item of the page's or a picture's, and for a menu
 * with no text: the browser's text for the selection, trimmed.
 */
export function getSelectionMenuAction(
  menuItemId: string | number,
  selectionText: string | undefined,
): SelectionMenuAction | null {
  const text = selectionText?.trim()
  if (!text) return null
  if (menuItemId === MENU_ID_SELECTION_TRANSLATE) return { kind: "translate", selectionText: text }
  if (menuItemId === MENU_ID_SELECTION_READ_ALOUD) return { kind: "readAloud", selectionText: text }
  if (
    typeof menuItemId === "string" &&
    menuItemId.startsWith(MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX)
  ) {
    const actionId = menuItemId.slice(MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX.length)
    return actionId ? { kind: "customAction", actionId, selectionText: text } : null
  }
  return null
}

/**
 * What the page item, "Translate", needs on in simple mode: the context menu, and page
 * translation, which it toggles.
 */
export const PAGE_CONTEXT_MENU_ITEM_FEATURES = [
  "contextMenu",
  "pageTranslation",
] as const satisfies FeatureTag

/**
 * The items Read Frog adds to the right-click menu of a text selection, in
 * order: translate, read aloud, then every enabled action. The background
 * creates the menu from this list and the settings page previews it, so the
 * two can't drift apart. The actions go while simple mode has custom AI
 * actions off; translate and read aloud answer to the context menu's own
 * switch only, not to the toolbar buttons of the same name.
 */
export function getSelectionContextMenuItems(config: Config): SelectionContextMenuItem[] {
  const items: (SelectionContextMenuItem & { feature?: FeatureTag })[] = [
    { id: MENU_ID_SELECTION_TRANSLATE, title: i18n.t("contextMenu.translateSelection") },
    { id: MENU_ID_SELECTION_READ_ALOUD, title: i18n.t("contextMenu.readAloudSelection") },
    ...getSelectionToolbarActions(config.selectionToolbar)
      .filter((action) => action.enabled !== false)
      .map((action) => ({
        id: `${MENU_ID_SELECTION_CUSTOM_ACTION_PREFIX}${action.id}`,
        title: action.name,
        feature: "customActions" as const,
      })),
  ]
  return items
    .filter((item) => isShown(config, item.feature))
    .map(({ id, title }) => ({ id, title }))
}
