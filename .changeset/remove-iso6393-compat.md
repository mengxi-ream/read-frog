---
"@read-frog/extension": patch
---

refactor(languages): stop reading the ISO 639-3 language codes that builds before v1.59.0 sent. The website's guide sets the target language by its BCP 47 tag, and the background takes page, subtitle, glossary and usage messages only with tags. Stored settings and glossaries from before v1.59.0 still read as before
