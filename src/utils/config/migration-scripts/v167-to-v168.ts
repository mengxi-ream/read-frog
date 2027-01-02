/**
 * Migration script from v167 to v168.
 *
 * Changes no data. v168 lets `pageTranslation.gestures.page` be
 * `twoFingerDoubleTap`, for phones whose system takes four-finger taps.
 *
 * The CONFIG_SCHEMA_VERSION bump is what protects the choice: 1.72.4 is on v167
 * without that value, and repairs it to the four-finger tap. Such a build
 * refuses a v168 config (Google Drive, import, backups) instead of taking it in
 * changed and uploading the result.
 *
 * IMPORTANT: This is a frozen snapshot. It imports nothing from the evolving
 * application code.
 */
export function migrate(oldConfig: any): any {
  return oldConfig
}
