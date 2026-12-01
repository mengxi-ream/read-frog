/**
 * Migration script from v134 to v135
 * - Adds `floatingButton.visible` and `selectionToolbar.visible`: whether the
 *   control shows on web pages, apart from whether the feature is on. Hiding
 *   it this way, from its × menu or its options page, leaves the feature on:
 *   only simple mode's switch (`enabled`) turns it off. Every config gets
 *   `true`. A control switched off before this version stays off as a
 *   feature: nothing tells whether that was meant to hide it or to turn it off.
 *
 * Idempotent: a value already stored is kept, and a config with nothing to
 * add is returned by identity.
 *
 * IMPORTANT: Migration scripts are frozen snapshots - never import constants,
 * helpers, or shared types.
 */

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function withVisible(control: unknown) {
  if (!isPlainObject(control) || typeof control.visible === "boolean") {
    return control
  }
  return { ...control, visible: true }
}

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig)) {
    return oldConfig
  }

  const floatingButton = withVisible(oldConfig.floatingButton)
  const selectionToolbar = withVisible(oldConfig.selectionToolbar)
  if (
    floatingButton === oldConfig.floatingButton &&
    selectionToolbar === oldConfig.selectionToolbar
  ) {
    return oldConfig
  }

  return {
    ...oldConfig,
    ...(floatingButton !== undefined && { floatingButton }),
    ...(selectionToolbar !== undefined && { selectionToolbar }),
  }
}
