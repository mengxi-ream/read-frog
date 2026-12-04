export const SELECTION_CONTENT_OVERLAY_LAYERS = {
  selectionOverlay: "z-2147483647",
  popover: "z-2147483646",
  popoverOverlay: "z-2147483647",
} as const

// The card that introduces a feature on a website (content-runtime/side/components/site-intro)
// stays until it is closed, so every layer above covers it: a popover the reader opened is never
// hidden under a card they didn't ask for.
export const SITE_INTRO_CARD_Z_INDEX = 2147483645

// The annotation glosses (utils/annotate/layer.ts) belong to the page's text,
// so every layer above covers them, the popover and the site intro card included.
export const ANNOTATION_LAYER_Z_INDEX = 2147483644

export const SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE = "data-rf-selection-overlay-root" as const
