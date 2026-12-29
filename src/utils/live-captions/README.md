# Live captions

Captions for whatever a tab is playing: its audio goes to the server, the words come back, and the page
translates and shows them. Change an interface below here first, then in the code.

## Modules

| Module                | Job                                                               | Where                                                                                                                                           | May depend on                           |
| --------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| Protocol              | Types shared by all others                                        | `protocol.ts`                                                                                                                                   | nothing                                 |
| Capture               | Reads a tab's audio as chunks                                     | `audio-source.ts` (interface), `offscreen/tab-audio-source.ts` (Chromium), `background/player-audio-source.ts` with `player-capture/` (Firefox) | protocol                                |
| Transport and session | One session: silence, connection, reconnecting, minutes, stopping | `session.ts`, `silence-gate.ts`, `server-messages.ts`, `metrics.ts`                                                                             | protocol, the capture **interface**     |
| Control               | Which tab runs, one at a time; start, stop, page changes, notices | `background/live-captions.ts`, `background/live-captions-backend.ts` (one per browser), `session-host.ts`, `messages.ts`                        | all of the above                        |
| Translation           | Splits words into sentences and translates them                   | `caption-pipeline.ts`, `word-segmenter.ts`                                                                                                      | protocol                                |
| Display               | The caption box, on any page                                      | `caption-display.ts` and the page's UI                                                                                                          | protocol, the translation module's view |

```
page:                        display -> translation -> protocol
background and offscreen:    control -> session -> capture interface -> protocol
                             control -> capture for this browser
```

- The two halves meet only in `LiveCaptionsEvent` and `LiveCaptionsState`. The page never sees a socket,
  a stream id or a server message; the session never sees a tab, a page or a translation.
- `session.ts` and the translation module take what they need as arguments and import no browser API, so
  tests run them without a browser.
- Recorded subtitles are not a dependency of any module here. Their overlay is one place the box can be
  mounted.
- Audio and recognized text are never stored, logged or sent anywhere but the server and the reader's
  translation provider.

How long a start takes can be read from the offscreen document's performance timeline: `metrics.ts` marks
`live-captions:start`, `audio-open`, `ready`, `first-sound`, `first-sent`, `first-partial` and `first-final`.
Connecting and opening the audio run at the same time.

## 1. Extension and server

`wss://<API>/live-transcription?language=en|ja|zh`, signed in by the site's cookie. The types are
`ServerMessage` and `ServerEndReason` in `protocol.ts`; `parseServerMessage` checks what arrives and ignores
what this version does not know.

| Extension sends   |                                                                               |
| ----------------- | ----------------------------------------------------------------------------- |
| binary frame      | 100 ms of 16 kHz mono PCM16, little-endian (`LIVE_AUDIO`), only after `ready` |
| `{"type":"stop"}` | finish the last sentence, then end                                            |

| Server sends                                      |                                                                |
| ------------------------------------------------- | -------------------------------------------------------------- |
| `ready {remainingSec}`                            | audio is taken from now on                                     |
| `partial`, `final` `{text, offsetMs, durationMs}` | see 3                                                          |
| `usage {audioMs, remainingSec}`                   | minutes as they are used                                       |
| `ended {reason, remainingSec}`                    | the last message; `remainingSec` is null where it is not known |

- Silence is not sent, so it uses no minutes. Offsets count the audio sent on this connection.
- `ended` with `server_shutdown`, or a close with no `ended`, makes the extension connect again. Every other
  reason ends the session and is shown to the reader.
- While there is no connection, the newest 10 s of audio is held and sent once the next one is ready.

## 2. Audio source

`AudioSource` in `audio-source.ts`: `start({onChunk, onEnded})` and `stop()`.

- A source hands over every chunk, silent ones too. The session decides what to send.
- Playing the sound back, if capturing silences the tab, is the source's job. So is following a player that
  swaps its media.
- It fails with an `AudioSourceError`: `no_player`, `protected` or `silent_source`.
- A browser gets live captions when it has a source: `support.ts` is the one switch every entry follows.

|                     | Chromium                         | Firefox 149 and later                                                                      |
| ------------------- | -------------------------------- | ------------------------------------------------------------------------------------------ |
| Reads               | the whole tab, with `tabCapture` | the players of one frame, with `captureStream`                                             |
| The session runs in | the offscreen document           | the background page                                                                        |
| The reader hears    | the capture, played back         | the player itself                                                                          |
| Can't caption       | nothing known                    | protected media, other sites' files without CORS, Web Audio, players never put in the page |

On Firefox the background puts `player-capture.js` into every frame when captions start, connects to the frame
with the best player, and follows the sound to another frame when that one goes quiet. In the frame, all audible
players are mixed, and a muted one is read when nothing is heard. Safari has neither API.

## 3. Recognition result

`LiveCaptionsEvent`, sent to the top frame of the captioned tab only.

| Event                  |                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `listening {language}` | A new run of captions: forget the earlier ones. `language` is what is spoken, for machine translation. Sent again when the language changes |
| `partial {text}`       | The current utterance from its start; the next event replaces it                                                                            |
| `final {text}`         | The utterance as it stays. The next event begins another                                                                                    |
| `ended {reason}`       | Once, last                                                                                                                                  |

A recognizer that tells settled words from unsettled ones can add that to `partial` as an optional field once the
server sends it: older versions ignore fields they do not know.

After a lost connection the last partial comes as a `final`, and there is no second `listening`.

`LiveCaptionsState`, read with `liveCaptionsState`, is for controls: tab, language, phase, whether the tab is
silent, and the seconds left.

## 4. Translation request

The pipeline's `translate(text, options)` gets, for provisional and finalized text alike:

```ts
interface TranslationContext {
  /** Source of the last finalized sentences, oldest first, 3 at most. */
  previousSentences: string[]
  /** What the reader sees now for the start of this same sentence. */
  shown?: { source: string; translation: string }
}
```

- `options` also holds `onPartial` for streaming and an `AbortSignal`.
- Machine translators ignore the context, and take the source language from `listening`.
- `previousSentences` starts empty at every `listening`.
- A translation is shown as final only when it is complete and was made for exactly the finalized text.

## 5. Caption box

The box takes `CaptionDisplayLine[]`, or null for nothing to show: `{key, text, translation}`.

- `key` is `f<n>` while sentence `n` is forming and `c<n>` once it is final, so the box keeps its place.
- A `c` line's `text` never changes, and its translation is set once.
- `translation` is empty until there is one. Before the first words, one line with the key `listening` says so.
