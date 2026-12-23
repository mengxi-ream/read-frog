---
"@read-frog/extension": patch
---

fix(translation): stop filling in prompt variables written in a page's own text. `{{webTitle}}`, `{{webContent}}` and the other prompt variables in a paragraph being translated, a selection or a subtitle now reach the AI as written, instead of being replaced with the page's title and text.
