import { appendMono, maxSeconds } from './pcm'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class Capture extends AudioWorkletProcessor {
  private readonly samples = new Float32Array(sampleRate * maxSeconds)
  private count = 0
  private sent = 0
  private finished = false

  constructor() {
    super()
    this.port.onmessage = () => this.finish()
  }

  private finish() {
    if (this.finished) return
    this.finished = true
    this.port.postMessage(this.samples.subarray(0, this.count), [this.samples.buffer])
  }

  process(inputs: Float32Array[][]) {
    if (this.finished) return false
    this.count += appendMono(inputs[0] ?? [], this.samples, this.count)
    if (this.count - this.sent >= sampleRate / 60) {
      let peak = 0
      for (; this.sent < this.count; this.sent++)
        peak = Math.max(peak, Math.abs(this.samples[this.sent]!))
      this.port.postMessage({ peak, count: this.count })
    }
    if (this.count === this.samples.length) this.finish()
    return !this.finished
  }
}

registerProcessor('capture', Capture)
