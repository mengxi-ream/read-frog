---
"@read-frog/extension": patch
---

feat(options): animate the sidebar icons and draw interface icons without the network. Sidebar icons on the options page move briefly when the pointer rests on their row, when keyboard focus reaches them, or when their page opens; sweeping the pointer down the sidebar sets nothing off, only one icon moves at a time, and nothing moves when the system asks for reduced motion. Group chevrons and the collapse button turn with a spring. Interface icons draw on the first frame without loading anything from the network; only icons typed into Custom AI Actions still load. Line icons all use the same stroke width, so a few that were drawn heavier or lighter (the floating button's close and lock marks, the selection toolbar, the help page cards) now match the rest
