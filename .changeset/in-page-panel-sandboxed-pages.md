---
"@read-frog/extension": patch
---

fix(side-panel): on pages their server sandboxes, such as files on raw.githubusercontent.com, the side panel in the page no longer opens blank: the frog and the popup's tile say it can't open there. A panel in the page that hasn't shown after 5 seconds closes again
