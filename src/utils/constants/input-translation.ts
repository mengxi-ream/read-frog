/**
 * What runs input translation in a text field: three quick presses of the space bar, or
 * `custom`, the key combination recorded in `inputTranslation.shortcut`.
 */
export const INPUT_TRANSLATION_HOTKEYS = ["tripleSpace", "custom"] as const
export type InputTranslationHotkey = (typeof INPUT_TRANSLATION_HOTKEYS)[number]

// The combination `custom` starts with: I for input. With Shift, because on a Mac Option+I
// alone is a dead key, which would start an accent in the very field it runs in.
export const DEFAULT_INPUT_TRANSLATION_SHORTCUT_KEY = "Alt+Shift+I"
