import type { AudioSource, AudioSourceSink } from "@/utils/live-captions/audio-source"
import { browser } from "#imports"
import { openMicrophone } from "@/utils/live-captions/microphone"
import { LIVE_AUDIO, PCM_WORKLET } from "@/utils/live-captions/protocol"

function captureTabAudio(streamId: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    // Chrome's own constraint for a tabCapture stream id; the standard types do not know it.
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
  } as MediaStreamConstraints)
}

/** The context must have the worklet already. */
function readPcm(
  context: AudioContext,
  stream: MediaStream,
  onChunk: (chunk: ArrayBuffer) => void,
) {
  const capture = new AudioWorkletNode(context, PCM_WORKLET.name, PCM_WORKLET.options)
  capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => onChunk(data)
  context.createMediaStreamSource(stream).connect(capture)
  // Without an input that plays, the worklet hands over nothing at all.
  const silence = new ConstantSourceNode(context, { offset: 0 })
  silence.connect(capture)
  silence.start()
}

/** More than this waiting, and the microphone has run ahead of the tab. */
const MAX_WAITING_CHUNKS = 3

/** The whole tab's audio, and the reader's microphone if asked, from the stream id Chrome's tabCapture gives the background. */
export function createTabAudioSource(streamId: string, withMicrophone = false): AudioSource {
  let stopped = false
  const cleanups: (() => void)[] = []
  const onStop = (cleanup: () => void) => {
    if (stopped) cleanup()
    else cleanups.push(cleanup)
  }

  /** What the microphone heard since the tab's last chunk. */
  let waiting: ArrayBuffer[] = []
  const readMicrophone = async (
    context: AudioContext,
    onMicrophone: AudioSourceSink["onMicrophone"],
  ) => {
    try {
      const stream = await openMicrophone()
      onStop(() => stream.getTracks().forEach((track) => track.stop()))
      if (stopped) return
      stream.getAudioTracks()[0]!.addEventListener("ended", () => onMicrophone(false))
      readPcm(context, stream, (chunk) => {
        waiting = [...waiting, chunk].slice(-MAX_WAITING_CHUNKS)
      })
      onMicrophone(true)
    } catch {
      onMicrophone(false)
    }
  }

  return {
    async start({ onChunk, onEnded, onMicrophone }) {
      const stream = await captureTabAudio(streamId)
      onStop(() => stream.getTracks().forEach((track) => track.stop()))
      stream.getAudioTracks()[0]!.addEventListener("ended", () => onEnded("audio_ended"))
      if (stopped) return

      // Capturing a tab silences it, so its audio is played from here. In a context of its own:
      // the other's 16 kHz would be heard.
      const playback = new AudioContext()
      onStop(() => void playback.close())
      playback.createMediaStreamSource(stream).connect(playback.destination)
      await playback.resume()
      if (stopped) return

      // The context resamples to 16 kHz; the node's channel settings downmix to mono.
      const capture = new AudioContext({ sampleRate: LIVE_AUDIO.sampleRate })
      onStop(() => void capture.close())
      await capture.audioWorklet.addModule(browser.runtime.getURL(PCM_WORKLET.path))
      if (stopped) return
      readPcm(capture, stream, (chunk) => onChunk(chunk, waiting.shift()))
      await capture.resume()
      // Not waited for: the tab is captioned whether the microphone opens or not.
      if (withMicrophone) void readMicrophone(capture, onMicrophone)
    },
    stop() {
      stopped = true
      for (const cleanup of cleanups.splice(0)) cleanup()
    },
  }
}
