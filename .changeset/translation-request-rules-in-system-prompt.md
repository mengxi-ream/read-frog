---
"@read-frog/extension": patch
---

fix(translation): stop translation-only models from translating Read Frog's own rules into the page. Since 1.67.0, the rules only some paragraphs need (HTML markers, formula placeholders, glossary terms, the passage around a selection) were sent next to the text to translate. A model made only for translation, such as a local Hy-MT, translated them too and showed them before a paragraph. They now go back to the end of the instructions, as they already did for custom prompts, and the message to translate holds only the text. Prompt caching works as before. Saved translations of paragraphs that needed these rules are translated again once. A paragraph that already shows translated rules but has no link, formula or glossary term of its own keeps them until its saved translation expires (7 days after it was made) or you clear the translation cache.
