---
"@read-frog/extension": patch
---

feat(side-panel): the selection toolbar and the right-click menu work on text in the side panel, as on a page. Select text in a Chat message, a Translate result or a Review card, and the toolbar shows: Translation and the AI actions open their cards in the panel, Speak reads the text aloud, and Ask follow-up opens a new conversation in the panel's Chat. Translate, Read aloud and the AI actions in the right-click menu used to do nothing on text in the side panel. Now Translate and the AI actions open the same cards there and Read aloud reads the text, in Chrome's and Edge's own side panel and in the one Read Frog shows in the page. Translate's text box keeps its own toolbar, and Chat's box gets none.
