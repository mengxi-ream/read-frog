---
"@read-frog/extension": patch
---

feat(tts): Pro and Ultra accounts can read aloud with the Read Frog voice, Read Frog's own speech service, from a switch in the Text to Speech settings. When Edge TTS fails for them, including `[CIRCUIT_OPEN]`, the error toast offers the Read Frog voice and reads the text again in it. It reads in the voice picked for Edge TTS when the service has it, and otherwise in the account's multilingual voice, at the extension's speed (the service goes from -50 to 100 percent), pitch and volume. Free and signed-out readers keep Edge TTS and see the same errors as before. The account's plan is read again whenever an extension page comes back into view, so an upgrade made on the website unlocks the switch and updates the plan badge without reloading the page
