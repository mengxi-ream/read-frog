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
| Translation           | Splits words into sentences and translates them                   | `caption-pipeline.ts`, `sentence-splitter.ts`, `translate-caption.ts`                                                                           | protocol                                |
| Word by word          | Lets words out evenly where the server translates, and keeps them | `caption-words.ts`, `floor.ts`, `translation-target.ts`                                                                                         | protocol                                |
| Display               | The caption box, on any page                                      | `content-runtime/live-captions/`, `caption-display.ts`                                                                                          | protocol, the translation module's view |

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

`wss://<API>/live-transcription?translateTo=zh`. `translateTo` is the reader's target language as a plain code,
left out where the server has none that is right, as for traditional Chinese. `microphone=1` adds the reader's
microphone, see below. The types are
`ServerMessage` and `ServerEndReason` in `protocol.ts`; `parseServerMessage` checks what arrives and ignores
what this version does not know.

| Extension sends   |                                                                               |
| ----------------- | ----------------------------------------------------------------------------- |
| binary frame      | 100 ms of 16 kHz mono PCM16, little-endian (`LIVE_AUDIO`), only after `ready` |
| `{"type":"stop"}` | finish the last sentence, then end                                            |

| Server sends                                                         |                                                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `ready {remainingSec, translates?, microphone?}`                     | audio is taken from now on; whether `translation` will follow                                    |
| `translation {text, speaker?}`                                       | what the translation goes on with; never taken back                                              |
| `partial`, `final` `{text, offsetMs, durationMs, language?, turns?}` | see 3; `turns` is `{speaker, text}[]`, the same text by who says it, where the server translates |
| `usage {audioMs, remainingSec}`                                      | minutes as they are used                                                                         |
| `ended {reason, remainingSec}`                                       | the last message; `remainingSec` is null where it is not known                                   |

- Every connection begins with `{"type":"auth","tokens":[…]}`, the values of the site's session cookies. An
  extension's WebSocket carries no `SameSite=Lax` cookie, which its `fetch` does. There can be several, as
  staging and production share a domain: the server takes the one it signed. They go in a frame and not in the
  URL, which servers log.
- Nobody picks the language: the server tells English, Japanese and Chinese apart, also when it changes within a
  connection, and names it in `language` (`en`, `ja` or `zh`) once it is sure.
- With `microphone=1` a binary frame begins with a byte that says what it holds: 1 the tab, 2 the microphone, 3 both,
  the tab's audio first and then as much of the microphone's. The server recognizes the two apart, and puts
  `source: "microphone"` on the `partial`, `final` and `translation` of what the reader says. Each source has an
  utterance of its own in progress. What is heard in both at once counts once towards the minutes.
  A server that does not put `microphone` in `ready` gets the tab's audio alone, without that byte. One that
  puts it there and does not translate gets the tab's audio alone too, with it.
- Connecting takes a second or more, so the popup has it done while the reader looks for the button
  (`liveCaptionsWarm`): only on a tab that plays, for an account that can start, and for 30 s. A start takes that
  connection over, with what came on it. No audio is sent before, so it uses no minutes.
- Silence is not sent, so it uses no minutes. Offsets count the audio sent on this connection.
- `ended` with `server_shutdown`, or a close with no `ended`, makes the extension connect again. Every other
  reason ends the session and is shown to the reader.
- The tries start over once a connection has brought words or stayed open 30 s, not when it is `ready`.
- While there is no connection, the newest 4 s of audio is held and sent once the next one is ready.
- On a network too slow to keep up, captions fall at most 6 s behind. Audio past that is skipped until 1 s is
  left to send, and the session goes on.

## 2. Audio source

`AudioSource` in `audio-source.ts`: `start({onChunk, onEnded, onMicrophone})` and `stop()`.

- A source hands over every chunk, silent ones too. The session decides what to send.
- Playing the sound back, if capturing silences the tab, is the source's job. So is following a player that
  swaps its media.
- The reader's microphone comes beside the tab's chunks, and is never played back. Without it the tab is captioned all
  the same, and `onMicrophone(false)` says so. Only Chromium has it, and only where the server translates: the switch
  is in the popup, and `microphone.html` asks for the permission. Each has its own silence gate.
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

| Event                               |                                                                                          |
| ----------------------------------- | ---------------------------------------------------------------------------------------- |
| `connecting`                        | A new run of captions: forget the earlier ones. Left out where the server is ready first |
| `listening {resumed, translates?}`  | The server takes audio. A new run, unless `resumed` after `reconnecting`                 |
| `translation {text, speaker?}`      | More of the server's translation, to be added to the last                                |
| `reconnecting`                      | The connection was lost and is tried again                                               |
| `partial {text, language?, turns?}` | The current utterance from its start; the next event replaces it                         |
| `final {text, language?, turns?}`   | The utterance as it stays. The next event begins another                                 |
| `ended {reason}`                    | Once, last                                                                               |

`partial`, `final` and `translation` carry `source: "microphone"` for what the reader says; "the current utterance" is
that of the same source. `microphone {state}` says `on`, `muted` or `unavailable` after `listening` and at every change,
where the reader asked for it. Muted, nothing of it is sent but the silence
that ends a sentence, and it stays muted in a run that replaces this one.

A recognizer that tells settled words from unsettled ones can add that to `partial` as an optional field once the
server sends it: older versions ignore fields they do not know.

After a lost connection the last partial comes as a `final`.

Before a start the page is asked with `liveCaptionsCanShow`. One that does not answer, as where the site is
turned off, gets no captions and costs no minutes; the same goes for a `listening` that does not arrive.

`LiveCaptionsState`, read with `liveCaptionsState`, is for controls: tab, phase, whether the tab is
silent, and the seconds left. A run that has heard nothing yet is not called silent for its first 5 s.

## 4. Translation request

Only where the server does not translate. Where it does, the provider set for subtitles is not asked, and
`translateWhileSpeaking` has no say. A target language changed meanwhile counts from the next start.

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
- Machine translators ignore the context. The source language is the one last heard, not the setting of page
  translation; until one is heard, the translator finds it out.
- `previousSentences` starts empty at every new run.
- While a sentence is being said, a translation that only adds to the one shown is shown at once. One that
  rewords it waits until the shown wording has been there 2 s: machine translators reword nearly every
  longer text. The mark at the end of a translation is left out until the sentence ends.
- A finished sentence shows the translation it had while it was being said, until its own is as long. It
  changes no more once `translating` is false.
- With `liveCaptions.translateWhileSpeaking` off, a sentence is translated only once it has ended. The
  pipeline asks each time, so a change counts from the next word.
- A finished sentence that is no longer `translating` and has no `translation` got none, after one retry.

## 5. Caption box

`LiveCaption` in `content-runtime/live-captions/atoms.ts`: `{lines, layer, status?, notice?, end?, language?}`, or null
while captions are off. A line is `{key, text, translation}`.

- `words` takes the place of `lines` where the server translates: two lines of the original and two of the
  translation. Words come out one at a time, and a full row moves up by a line.
  A word of the original is shown as soon as it is heard, and may still be corrected for 1.5 s.
  Another speaker starts another line. Once two have spoken, each has a disc with their number.
  The reader's own words always have one that says so. When the tab and the reader talk at once, one is shown until
  they pause or end, for 4 s at most, and then the other (`floor.ts`).
- `key` is `f<n>` while sentence `n` is forming and `c<n>` once it is final, so the box keeps its place.
- A `c` line's `text` never changes. `translation` is empty until there is one.
- `status` is `connecting`, then `listening` until the first words, and `reconnecting` over the caption that was there.
- `end` says why captions stopped or did not start, with the one thing to do about it (`notice-action.ts`). The popup
  says the same for its tab, and before a start what the account lacks.
- Stopping is possible in the popup and over the captions, and muting the microphone over the captions, where the controls show as the pointer moves.
- `layer` is `player` where the page has a video subtitles layer to see, otherwise `page`. The top frame alone
  shows captions, so a tab never has two boxes.
- The layer over the page lies over the largest video that is heard (`page-layer/page-frame.ts`), and follows it.
  It covers the window where there is none, where the video is mostly out of view, and in calls.
- The box is sized by the height of the video, smaller than video subtitles as it is four lines high, and at most
  36 em wide. Over a window its text stops growing at a height of 800 px.
- `notice` takes the translation's row while translations fail. Minutes are in the popup only.
- Font, colours and position are the video subtitles' settings. While the original has the
  default size and colour, it is shown smaller and dimmer than its translation. What is shown and
  `translateWhileSpeaking` are `liveCaptions` in the config, set on the options page.
