---
"@read-frog/extension": patch
---

fix(subtitles): try held subtitle translations again when the video plays on after a pause. After an error such as a Built-in AI model that couldn't run, the error message stayed over the player and every subtitle line stayed hidden, even once the model was back, until subtitles were turned off and on or the page was reloaded. A model that Built-in AI's status reported unavailable also left its lines untranslated for good; those lines are now tried again too
