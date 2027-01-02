import { browser, storage } from "#imports"

/** Whether this browser can listen to the reader beside the tab: only where the whole tab is captured. */
export const HAS_LIVE_CAPTIONS_MICROPHONE =
  import.meta.env.BROWSER !== "firefox" && import.meta.env.BROWSER !== "safari"

/** Kept out of the synced settings: the permission it needs is given to one browser. */
export const isMicrophoneWanted = storage.defineItem<boolean>("local:liveCaptionsMicrophone", {
  fallback: false,
})

/** A page of ours that can ask for it: Chrome shows no prompt for the popup or the offscreen document. */
export const getMicrophonePageUrl = () => browser.runtime.getURL("/microphone.html")

export async function isMicrophoneGranted(): Promise<boolean> {
  const { state } = await navigator.permissions.query({ name: "microphone" })
  return state === "granted"
}

/** Throws when the reader refuses, or has none. */
export async function openMicrophone(): Promise<MediaStream> {
  const audio = { channelCount: 1, noiseSuppression: true, autoGainControl: true }
  const open = (echoCancellation: unknown) =>
    navigator.mediaDevices.getUserMedia({
      audio: { ...audio, echoCancellation } as MediaTrackConstraints,
    })
  try {
    // From Chrome 141: takes out all that the computer plays, and so the meeting on loudspeakers.
    return await open({ exact: "all" })
  } catch (error) {
    if (!(error instanceof OverconstrainedError || error instanceof TypeError)) throw error
    return open(true)
  }
}
