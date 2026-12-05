---
"@read-frog/extension": patch
---

fix(page-translation): stop translating live prices, clocks and counters over and over. A paragraph whose numbers kept changing was translated again up to 36 times a minute for as long as the page stayed open, using Built-in AI credit each time, and once the credit ran out it was refused just as often. Now it is translated again for its first few number changes, then keeps its last translation, with the new numbers written into it in translation-only mode; a change to its words still translates it again. Once Built-in AI refuses a page, its translated paragraphs stop asking again until you come back to the tab, while new paragraphs still ask; one that changes meanwhile shows its original text. If you pick another translation provider instead, they ask again from their next change.
