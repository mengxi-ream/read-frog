// The website's bento.css (apps/www/src/styles/bento.css) for the scenes in ./scenes.tsx,
// scoped to `.rf-art` and fed by the extension's theme. The website's tiles are light only;
// the `.dark` block is added so a scene reads on the dark card too. Mounted with the card
// alone, so pages without one carry none of it.
export const INTRO_ART_CSS = `
.rf-art {
  --bento-ease: cubic-bezier(0.22, 1, 0.36, 1);
  --bento-spring: cubic-bezier(0.34, 1.4, 0.64, 1);
  --art-card: var(--rf-popover);
  --art-panel: color-mix(in oklab, var(--rf-foreground) 2.5%, var(--art-card));
  --art-ring: color-mix(in oklab, var(--rf-foreground) 7%, transparent);
  --art-texture: color-mix(in oklab, var(--rf-foreground) 5%, transparent);
  --art-bar: color-mix(in oklab, var(--rf-foreground) 10%, var(--art-card));
  --art-heading: color-mix(in oklab, var(--rf-foreground) 20%, var(--art-card));
  --art-window: var(--art-card);
  --art-window-shadow: color-mix(in oklab, var(--rf-foreground) 22%, transparent);
  --art-strip: color-mix(in oklab, var(--rf-foreground) 5%, var(--art-card));
  --art-surface: color-mix(in oklab, var(--rf-foreground) 4%, var(--art-card));
  --art-data: color-mix(in oklab, var(--rf-accent) 38%, var(--art-card));
  --art-accent: var(--rf-accent);
  background-color: var(--art-panel);
  background-image: repeating-linear-gradient(-45deg, var(--art-texture) 0 1px, transparent 1px 7px);
  box-shadow: inset 0 0 0 1px var(--art-ring);
}
.dark .rf-art {
  --art-panel: color-mix(in oklab, var(--rf-foreground) 3%, var(--art-card));
  --art-ring: color-mix(in oklab, var(--rf-foreground) 9%, transparent);
  --art-texture: color-mix(in oklab, var(--rf-foreground) 4%, transparent);
  --art-window: color-mix(in oklab, var(--rf-foreground) 7%, var(--art-card));
  --art-window-shadow: rgb(0 0 0 / 55%);
  --art-bar: color-mix(in oklab, var(--rf-foreground) 16%, var(--art-card));
  --art-heading: color-mix(in oklab, var(--rf-foreground) 30%, var(--art-card));
  --art-strip: color-mix(in oklab, var(--rf-foreground) 10%, var(--art-card));
  --art-surface: color-mix(in oklab, var(--rf-foreground) 10%, var(--art-card));
  --art-data: color-mix(in oklab, var(--rf-accent) 55%, var(--art-card));
}
.rf-art .art-win {
  background-color: var(--art-window);
  border-radius: calc(var(--rf-radius) * 0.8);
  box-shadow: 0 0 0 1px var(--art-ring), 0 8px 20px -10px var(--art-window-shadow);
}
.rf-art .b-rise { animation: b-rise var(--t, 450ms) var(--e, var(--bento-ease)) var(--d, 0ms) both; }
.rf-art .b-slide { animation: b-slide var(--t, 450ms) var(--e, var(--bento-ease)) var(--d, 0ms) both; }
.rf-art .b-move { animation: b-move var(--t, 500ms) var(--e, var(--bento-ease)) var(--d, 0ms) both; }
.rf-art .b-pop { animation: b-pop var(--t, 420ms) var(--e, var(--bento-spring)) var(--d, 0ms) both; }
.rf-art .b-wipe { animation: b-wipe var(--t, 420ms) var(--e, var(--bento-ease)) var(--d, 0ms) both; }
.rf-art .b-draw { animation: b-draw var(--t, 600ms) var(--e, var(--bento-ease)) var(--d, 0ms) both; }
.rf-art .b-travel { animation: b-travel var(--t, 600ms) var(--e, ease-in-out) var(--d, 0ms) both; }
.rf-art .b-travel { opacity: 0; }
.rf-art .b-draw { stroke-dasharray: 1; }
@keyframes b-rise { from { opacity: 0; transform: translateY(var(--y, 8px)); } }
@keyframes b-slide { from { opacity: 0; transform: translateX(var(--x, -12px)); } }
@keyframes b-move { from { transform: translate(var(--x, 0px), var(--y, 0px)); } }
@keyframes b-pop { from { opacity: 0; transform: scale(var(--s, 0.6)); } }
@keyframes b-wipe { from { clip-path: inset(0 100% 0 0); } }
@keyframes b-draw { from { stroke-dashoffset: 1; } }
@keyframes b-travel { from { opacity: 0; transform: none; } 15%, 85% { opacity: 1; } to { opacity: 0; transform: translateX(var(--x, 24px)); } }

/* The card's entrance: down from the page's top bar, no bounce. */
.rf-intro-enter { animation: rf-intro-in 420ms cubic-bezier(0.22, 1, 0.36, 1) both; }
@keyframes rf-intro-in { from { opacity: 0; transform: translateY(-10px) scale(0.98); } }
@media (prefers-reduced-motion: reduce) {
  .rf-art *, .rf-intro-enter { animation: none !important; }
}
`
