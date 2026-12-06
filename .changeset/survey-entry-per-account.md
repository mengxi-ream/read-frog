---
"@read-frog/extension": patch
---

fix(survey): the survey entry in the settings sidebar now follows the signed-in account. A survey can be meant for some members only, so signing in, signing out or switching accounts asks the server again at once, instead of keeping the previous account's answer for up to six hours
