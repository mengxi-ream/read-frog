---
"@read-frog/extension": patch
---

feat(subtitles): say how long AI subtitles will take, by the site and the video's length, instead of "estimated 3 min" for every video. Before you ask, the Request AI subtitles row shows the wait, in seconds when it is under a minute (about 10 s for a 1-minute X clip, about 2 min for a 20-minute YouTube video). While they are made, the message on the video counts down, says when they are almost ready, and says so when it takes longer than usual. Short clips get no number, since they are done before it could be read. Accounts that can't use AI subtitles see the plan they need in that spot instead. The row's tooltip now says you can keep watching while they are made
