---
"@read-frog/extension": patch
---

refactor(difficult-words): stop asking the server whether an account may scan. Difficult words is open to every signed-in account, so its controls show without that request; signed-out readers still get the way to log in
