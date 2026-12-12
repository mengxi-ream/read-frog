---
"@read-frog/extension": patch
---

feat(analytics): while Analytics is on, record every translation that worked and an install's first one. Each page, selection, input, Translation Hub or video subtitle translation that succeeds sends which feature and entry point it came from and whether Built-in AI, a free translator or the user's own provider ran it; the install's first also sends a one-time event, and the extension remembers it was sent so it never repeats. They hold no text, addresses or titles, and with Analytics off nothing is sent.
