export const SELECTION_CONTENT_OVERLAY_LAYERS = {
  selectionOverlay: "z-2147483647",
  popover: "z-2147483646",
  popoverOverlay: "z-2147483647",
} as const

// The cards that come up on their own and stay until they are closed: the one that introduces a
// feature on a website (content-runtime/side/components/site-intro) and the difficult-words
// spot-check. Every layer above covers them: a popover the reader opened is never hidden under a
// card they didn't ask for.
export const UNASKED_CARD_Z_INDEX = 2147483645

// The annotation glosses (utils/annotate/layer.ts) belong to the page's text,
// so every layer above covers them, the popover and the site intro card included.
export const ANNOTATION_LAYER_Z_INDEX = 2147483644

export const SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE = "data-rf-selection-overlay-root" as const
