// Renders the real "dictionary cloze" card template for review.mjs. run.mjs bundles this file
// against the monorepo (apps/www dependencies), so the card matches the website exactly.
import { LAYOUT_THEME_TOKENS } from "@read-frog/layout-engine/contract"
import { LayoutView } from "@read-frog/layout-engine/react"
import {
  CARD_FACE_HOST,
  buildCardFaceScope,
  cardFaceLayout,
  cardTemplatePresets,
} from "@repo/card-engine"
import { createElement as h } from "react"
import { createRoot } from "react-dom/client"

let columns
let cells
let cloze
let labels

// values: keyed by column name, in the extension's interface language, as "save to notebase"
// names them. hint: the website's label for the hint button. Returns the preset's name.
window.__setup = (values, hint) => {
  labels = { dictionaryCloze: { hint } }
  columns = Object.keys(values).map((name, i) => ({
    id: `col${i}`,
    name,
    config: { type: "string" },
  }))
  cells = Object.fromEntries(columns.map((c) => [c.id, values[c.name]]))
  const presets = cardTemplatePresets(columns)
  cloze = presets.find((p) => p.kind === "dictionary-cloze")
  if (!cloze)
    throw new Error(
      `No cloze preset for columns ${Object.keys(values).join(", ")}: ${presets.map((p) => p.kind)}`,
    )
  return cloze.name
}

const THEME = {
  popover: "var(--card)",
  "popover-foreground": "var(--card-foreground)",
  muted: "var(--muted)",
  "muted-foreground": "var(--muted-foreground)",
  border: "var(--border)",
  ring: "var(--ring)",
  secondary: "var(--secondary)",
  accent: "var(--accent)",
  radius: "var(--radius)",
}
const style = Object.fromEntries(LAYOUT_THEME_TOKENS.map((t) => [`--rf-${t}`, THEME[t]]))
const speak = {
  adapter: { play: async () => {}, stop: () => {} },
  labels: { speak: "Read aloud", loading: "Loading", playing: "Stop" },
}

window.__mount = (el, side) => {
  const face = cloze.config[side]
  const scope = buildCardFaceScope({ columns, cells, labels, variantKey: "default", side })
  createRoot(el).render(
    h(
      "div",
      { "data-card-face": side, style },
      h(LayoutView, {
        host: CARD_FACE_HOST,
        theme: "dark",
        hostAttributes: { "data-side": side },
        fontStack: "var(--font-sans)",
        source: cardFaceLayout(face, columns),
        scope,
        status: "done",
        speak,
        onWarn: (code, detail) => console.warn("layout", code, JSON.stringify(detail)),
      }),
    ),
  )
}
