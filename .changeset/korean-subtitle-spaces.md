---
"@read-frog/extension": patch
---

fix(subtitles): keep the spaces between words in Korean subtitles. With AI smart segmentation on, YouTube auto-captions in Korean lost every space, because Korean was joined like Chinese and Japanese. With it off, Korean, Spanish, French, German and every other spaced language except English lost the space where two caption lines met
