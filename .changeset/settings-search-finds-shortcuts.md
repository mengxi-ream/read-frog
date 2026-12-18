---
"@read-frog/extension": patch
---

fix(options): the settings search finds a setting by the page and section it is on, so "shortcuts" or "快捷键" lists every shortcut. It matches the words you type instead of letters scattered through a description, and puts settings whose name matches first. Spaces and punctuation don't matter, so "AI指令" finds "AI 指令", and English names work in every interface language. Each page in the sidebar is a result of its own, and settings the search used to miss, such as the Annotate and side panel shortcuts, Word lookup action and Help & Community, are in it now.
