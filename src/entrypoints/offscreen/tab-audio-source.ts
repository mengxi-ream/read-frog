import type { AudioSource, AudioSourceSink } from "@/utils/live-captions/audio-source"
import { browser } from "#imports"
import { LIVE_AUDIO } from "@/utils/live-captions/protocol"

const PCM_WORKLET_PATH = "/live-captions/pcm-worklet.js"
const PCM_WORKLET_NAME = "pcm-capture"

function captureTabAudio(streamId: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    // Chrome's own constraint for a tabCapture stream id; the standard types do not know it.
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
  } as MediaStreamConstraints)
}

async function readPcm(
  context: AudioContext,
  stream: MediaStream,
  onChunk: AudioSourceSink["onChunk"],
) {
  await context.audioWorklet.addModule(browser.runtime.getURL(PCM_WORKLET_PATH))
  const capture = new AudioWorkletNode(context, PCM_WORKLET_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
    channelInterpretation: "speakers",
  })
  capture.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => onChunk(data)
  context.createMediaStreamSource(stream).connect(capture)
  await context.resume()
}

/** The whole tab's audio, from the stream id Chrome's tabCapture gives the background. */
export function createTabAudioSource(streamId: string): AudioSource {
  let stopped = false
  const cleanups: (() => void)[] = []
  const onStop = (cleanup: () => void) => {
    if (stopped) cleanup()
    else cleanups.push(cleanup)
  }

  return {
    async start({ onChunk, onEnded }) {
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
      await readPcm(capture, stream, onChunk)
    },
    stop() {
      stopped = true
      for (const cleanup of cleanups.splice(0)) cleanup()
    },
  }
}
