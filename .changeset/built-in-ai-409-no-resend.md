---
"@read-frog/extension": patch
---

fix(built-in-ai): stop resending a Built-in AI request the server has refused as already used. When a page or subtitle translation's request comes back "Hosted AI request ID has already been used." (409), the extension shows the error right away instead of sending the same request again for the same refusal. When the server says it is still answering that request, the extension waits as long as the server says (5 seconds today) and asks once more, within its usual two retries; if the server is still answering then, the error shows. The first retry of each Built-in AI request is now noted in the local diagnostic log, with its error's status and kind and how long the send ran.
