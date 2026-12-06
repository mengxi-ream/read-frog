// Runs on the audio thread. Packs mono float samples into 100 ms PCM16 chunks
// (1600 samples at the context's 16 kHz).
const CHUNK_SAMPLES = 1600

const toInt16 = (sample) => {
  const clamped = Math.max(-1, Math.min(1, sample))
  return clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
}

class PcmCapture extends AudioWorkletProcessor {
  chunk = new Int16Array(CHUNK_SAMPLES)
  filled = 0

  process([input]) {
    const samples = input[0]
    if (!samples) return true

    for (const sample of samples) {
      this.chunk[this.filled++] = toInt16(sample)
      if (this.filled === CHUNK_SAMPLES) this.flush()
    }
    return true
  }

  flush() {
    const { buffer } = this.chunk.slice()
    this.port.postMessage(buffer, [buffer])
    this.filled = 0
  }
}

registerProcessor("pcm-capture", PcmCapture)
