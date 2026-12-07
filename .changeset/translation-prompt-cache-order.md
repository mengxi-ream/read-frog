---
"@read-frog/extension": patch
---

perf(translation): put the part of a translation prompt that every request shares first, so AI providers can bill it at their cached-input price (a tenth of the normal price on Claude and GPT, about a fiftieth on DeepSeek). The translation rules come first, then the page's or video's title and summary, and the rules only some paragraphs need (HTML markers, formula placeholders, glossary terms, the passage around a selection) move next to the text being translated. A custom prompt keeps the layout it had, since its own text may not mark where the text to translate starts. With your own Claude API key, requests now also mark these parts for Claude's prompt cache. Translations read the same, but translations made before this update with a built-in prompt, or with a custom prompt whose system prompt is empty, are not reused: each page and subtitle line is translated again once.
