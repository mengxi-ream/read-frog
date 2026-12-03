export const SELECTION_CONTENT_OVERLAY_LAYERS = {
  selectionOverlay: "z-2147483647",
  popover: "z-2147483646",
  popoverOverlay: "z-2147483647",
} as const

// The annotation glosses (utils/annotate/layer.ts) belong to the page's text,
// so every layer above covers them, the popover included.
export const ANNOTATION_LAYER_Z_INDEX = 2147483645

export const SELECTION_CONTENT_OVERLAY_ROOT_ATTRIBUTE = "data-rf-selection-overlay-root" as const
