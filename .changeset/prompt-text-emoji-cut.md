---
"@read-frog/extension": patch
---

fix(ai): text cut to fit a prompt no longer splits an emoji at the cut. Half an emoji made Anthropic models reject the request as invalid JSON, so note suggestions, selection translation and page translation could fail on pages with emoji
