/** Browsers with an `AudioSource` built for them; every way into live captions follows this. */
const BROWSERS_WITHOUT_AUDIO_SOURCE = ["firefox", "safari"]

export const HAS_LIVE_CAPTIONS = !BROWSERS_WITHOUT_AUDIO_SOURCE.includes(import.meta.env.BROWSER)
