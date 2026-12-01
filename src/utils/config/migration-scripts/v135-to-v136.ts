/**
 * Migration script from v135 to v136
 * - Adds `pdf.viewerButton`: whether the browser's own PDF viewer shows the
 *   "Open in Read Frog" button, which hands the PDF to the website's PDF
 *   reader. On for every config, as for a fresh install.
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

export function migrate(oldConfig: any): any {
  if (!isPlainObject(oldConfig)) {
    return oldConfig
  }

  const pdf = isPlainObject(oldConfig.pdf) ? oldConfig.pdf : {}
  if (typeof pdf.viewerButton === "boolean") {
    return oldConfig
  }

  return { ...oldConfig, pdf: { ...pdf, viewerButton: true } }
}
