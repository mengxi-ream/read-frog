---
"@read-frog/extension": patch
---

fix(annotation): draw annotation meanings under the selection popover. They were drawn over the popover's own text, and a meaning the popover covered when the page changed stayed hidden after the popover moved away, until the page changed again
