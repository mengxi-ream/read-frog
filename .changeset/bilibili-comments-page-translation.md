---
"@read-frog/extension": patch
---

fix(page-translation): translate the comments under Bilibili videos, including ones that load later. The comment list sits in shadow roots and shows a spinner first; page translation watched the spinner instead of the shadow root, so it never saw the comments that replaced it. Text in a shadow root is also no longer translated twice when its paragraph wraps it in an inline element
