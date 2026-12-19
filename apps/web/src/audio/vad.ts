import { frameSize, PcmFrames } from './frames'
import { StreamingResampler, maxSeconds, outputRate, segmentationSeconds } from './pcm'
import type { Segmenter, SegmentStatus } from './segmenter'
import type { Silero } from './silero'

export type VadStats = {
  segmentation?: SegmentStatus
  probability: number
  frames: number
  mean: number
  maximum: number
  p95: number
  backlog: number
  peakBacklog: number
}

export class VadOverflow extends Error {}

export class VadPipeline {
  private readonly model: Pick<Silero, 'predict' | 'release'>
  private readonly segmenter?: Segmenter
  private tail?: Float32Array
  private readonly resampler: StreamingResampler
  private readonly queue: Float32Array[] = []
  private readonly timings: number[] = []
  private peak = 0
  private maximum = 0
  private total = 0
  private probability = 0
  private pending: Promise<void> = Promise.resolve()
  private closed = false
  private running = false
  private released = false
  private readonly frames = new PcmFrames((frame, valid) => {
    if (valid !== frameSize) {
      if (this.segmenter) this.tail = frame.slice(0, valid)
      return
    }
    // PcmFrames lends its storage only until the callback returns.
    if (
      this.queue.length >= 8 ||
      this.timings.length + this.queue.length + Number(this.running) >=
        Math.floor(((this.segmenter ? segmentationSeconds : maxSeconds) * outputRate) / frameSize)
    )
      throw new VadOverflow()
    this.peak = Math.max(this.peak, this.queue.length + Number(this.running))
    this.queue.push(frame.slice())
  })

  constructor(rate: number, model: Pick<Silero, 'predict' | 'release'>, segmenter?: Segmenter) {
    this.segmenter = segmenter
    this.model = model
    this.resampler = new StreamingResampler(rate)
  }

  async push(block: Float32Array | 'finish') {
    if (this.closed) throw new Error('VAD session ended')
    if (block === 'finish') {
      this.closed = true
      this.resampler.finish(this.frames.write)
      this.frames.finish()
    } else this.resampler.push(block, this.frames.write)
    if (this.queue.length && !this.running) this.pending = this.drain()
    await this.pending
    if (block === 'finish' && !this.released) this.segmenter?.finish(this.tail)
  }

  private async drain() {
    this.running = true
    try {
      while (this.queue.length) {
        const start = performance.now()
        const frame = this.queue.shift()!
        this.probability = await this.model.predict(frame)
        if (this.released) return
        const elapsed = performance.now() - start
        this.maximum = Math.max(this.maximum, elapsed)
        this.total += elapsed
        this.timings.push(elapsed)
        this.segmenter?.push(frame, this.probability)
      }
    } catch (error) {
      this.closed = true
      this.queue.length = 0
      throw error
    } finally {
      this.running = false
    }
  }

  stats(): VadStats {
    const sorted = [...this.timings].sort((a, b) => a - b)
    return {
      segmentation: this.segmenter?.status(),
      probability: this.probability,
      frames: sorted.length,
      mean: this.total / (sorted.length || 1),
      maximum: this.maximum,
      p95: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0,
      backlog: this.queue.length,
      peakBacklog: this.peak,
    }
  }

  async release() {
    if (this.released) return
    this.released = true
    this.segmenter?.cancel()
    this.tail = undefined
    this.closed = true
    this.queue.length = 0
    await this.pending.catch(() => undefined)
    await this.model.release()
  }
}
