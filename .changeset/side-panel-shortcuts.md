---
"@read-frog/extension": patch
---

feat(side-panel): add keyboard shortcuts for the side panel. Alt+Shift+S opens it on Chat and closes it again, and Alt+Shift+L opens it on Translate, in Chrome, Edge and Firefox. ChromeOS keeps those keys for itself, so on a Chromebook they start unset. They are the browser's own shortcuts, so in Firefox they open the sidebar, which a click on the floating button can't. Options > Shortcuts lists them under "Side panel", with a button to change them in the browser's shortcut settings. The floating button's side panel tooltip shows the keys, and in Firefox its hint says to press them.
