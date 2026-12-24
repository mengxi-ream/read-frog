---
"@read-frog/extension": patch
---

feat(analytics): record when the difficult-words level picker is shown, answered or closed, so we can find out where people get stuck. Each record says which language was asked about and, if you closed the picker, how; never the level you pick. Nothing is sent with usage analytics turned off
