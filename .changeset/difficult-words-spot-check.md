---
"@read-frog/extension": patch
---

feat(difficult-words): ask the reader whether they know a word, so that the right words get marked. With difficult words on, a card at the top right shows one of the page's words in its sentence and asks "Do you know this word?", then the next, up to three a page. "I know it" stops the word being marked, with Undo, and either answer adjusts which words are marked from then on. The card waits until the reader has settled into the page, leaves after 30 seconds without an answer, and ✕ or Esc ends it for that page. No new words are picked once six have been answered in a language within 24 hours
