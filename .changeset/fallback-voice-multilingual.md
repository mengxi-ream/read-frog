---
"@read-frog/extension": patch
---

fix(tts): Move a fallback voice set to en-US-GuyNeural or en-US-DavisNeural, old defaults that read only English, to today's default, en-US-AndrewMultilingualNeural, so text whose language read aloud can't tell isn't read by an English-only voice.
