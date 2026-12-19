import { appendMono, maxSeconds, segmentationSeconds } from './pcm'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

const blockSize = 1024
class Capture extends AudioWorkletProcessor {
  private readonly buffers = Array.from({ length: 16 }, () => new Float32Array(blockSize))
  private current?: Float32Array
  private count = 0
  private used = 0
  private finished = false

  private readonly limit: number

  constructor(options?: AudioWorkletNodeOptions) {
    super()
    this.limit =
      sampleRate * (options?.processorOptions?.segment ? segmentationSeconds : maxSeconds)
    this.port.onmessage = ({ data }) => {
      if (this.finished) return
      if (data === 'stop') this.finish()
      else this.buffers.push(data)
    }
  }

  private send() {
    const buffer = this.current!
    this.current = undefined
    const block = this.used === blockSize ? buffer : buffer.subarray(0, this.used)
    let peak = 0
    for (let i = 0; i < this.used; i++) peak = Math.max(peak, Math.abs(block[i]!))
    this.port.postMessage({ block, peak, count: this.count }, [buffer.buffer])
    this.used = 0
  }

  private finish() {
    this.finished = true
    if (this.used) this.send()
    this.port.postMessage('finish')
  }

  process(inputs: Float32Array[][]) {
    if (this.finished) return false
    const channels = inputs[0]
    if (!channels?.[0]) return true
    const remaining = this.limit - this.count
    const length = Math.min(channels[0].length, remaining)
    let offset = 0
    while (offset < length) {
      const buffer = (this.current ??= this.buffers.pop())
      if (!buffer) {
        this.finished = true
        this.port.postMessage('overflow')
        return false
      }
      const written = appendMono(channels, buffer, this.used, offset, length)
      offset += written
      this.used += written
      this.count += written
      if (this.used === blockSize) this.send()
    }
    if (length === remaining) this.finish()
    return !this.finished
  }
}

registerProcessor('capture', Capture)
