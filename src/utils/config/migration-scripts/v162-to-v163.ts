/**
 * Migration script from v162 to v163.
 *
 * Adds `imageTranslation`: `enabled`, simple mode's switch for picture
 * translation, on; `buttonsVisible`, whether its buttons show on the pictures
 * of a translated page, on; and `buttonsHiddenPatterns`, the sites they don't
 * show on, none.
 *
 * Its tool in the floating button's Toolkit starts off the column above the
 * frog: a tool that `floatingButton.unpinned` lacks counts as pinned, so it is
 * added there, unless the stored order has it already, which only a newer page
 * that saved the tools ahead of this migration writes.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

const TOOL = "imageTranslation"

function withToolUnpinned(floatingButton: any): any {
  if (!isPlainObject(floatingButton)) return floatingButton
  const order = Array.isArray(floatingButton.order) ? floatingButton.order : []
  const unpinned = Array.isArray(floatingButton.unpinned) ? floatingButton.unpinned : []
  if (order.includes(TOOL) || unpinned.includes(TOOL)) return floatingButton
  return { ...floatingButton, unpinned: [...unpinned, TOOL] }
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig)) {
    return oldConfig
  }

  const pictures = isPlainObject(oldConfig.imageTranslation) ? oldConfig.imageTranslation : {}

  return {
    ...oldConfig,
    ...("floatingButton" in oldConfig && {
      floatingButton: withToolUnpinned(oldConfig.floatingButton),
    }),
    imageTranslation: {
      ...pictures,
      enabled: typeof pictures.enabled === "boolean" ? pictures.enabled : true,
      buttonsVisible: typeof pictures.buttonsVisible === "boolean" ? pictures.buttonsVisible : true,
      buttonsHiddenPatterns: Array.isArray(pictures.buttonsHiddenPatterns)
        ? pictures.buttonsHiddenPatterns
        : [],
    },
  }
}
