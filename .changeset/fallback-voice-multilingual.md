---
"@read-frog/extension": patch
---

fix(tts): Move a fallback voice still on the old default, en-US-DavisNeural, which reads only English, to today's default, en-US-AndrewMultilingualNeural, so text whose language read aloud can't tell isn't read by an English-only voice.
