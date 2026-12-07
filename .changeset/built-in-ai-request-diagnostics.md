---
"@read-frog/extension": patch
---

feat(built-in-ai): while Analytics is on, each Built-in AI request also says what it was made of: the extension's version, how many characters of it are instructions, context and the text being worked on, and the feature's settings (such as smart context, a custom prompt, glossary terms and how many paragraphs or subtitle lines go in one request). Read Frog keeps them beside the request's usage to explain changes in it. They hold counts and flags only, never text, addresses or titles, and with Analytics off nothing extra is sent. Requests behave and cost the same either way
