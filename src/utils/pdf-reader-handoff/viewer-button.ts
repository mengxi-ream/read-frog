/**
 * Whether the browser's own PDF viewer can show "Open in Read Frog". Chrome and
 * Edge run content scripts in that viewer's top frame; Firefox's pdf.js viewer
 * runs none (measured in Firefox 160), so its options leave the switch out.
 */
export function hasPdfViewerButton(): boolean {
  return import.meta.env.BROWSER !== "firefox"
}
