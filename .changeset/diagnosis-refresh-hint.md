---
"@read-frog/extension": patch
---

fix(popup): offer a refresh when "Diagnose this page" finds no Read Frog on a page it can run on. A tab that was open when the extension updated keeps no Read Frog of its own until it loads again, and the popup used to say Read Frog can't run there. It now says to refresh the page, with a Refresh button. Browser pages, the extension store and sites turned off in Read Frog still say it can't run.
