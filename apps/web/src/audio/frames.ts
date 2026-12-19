export const frameSize = 512

export class PcmFrames {
  private readonly frame = new Float32Array(frameSize)
  private readonly consume: (frame: Float32Array, valid: number) => void
  private length = 0
  private ended = false

  // The consumer borrows the buffer only for the duration of the callback.
  constructor(consume: (frame: Float32Array, valid: number) => void) {
    this.consume = consume
  }

  readonly write = (sample: number) => {
    if (this.ended) throw new Error('Frames finalized')
    this.frame[this.length++] = sample
    if (this.length === frameSize) {
      this.consume(this.frame, frameSize)
      this.length = 0
    }
  }

  finish() {
    if (this.ended) return
    this.ended = true
    if (this.length) {
      this.frame.fill(0, this.length)
      this.consume(this.frame, this.length)
    }
  }

  reset() {
    this.frame.fill(0)
    this.length = 0
    this.ended = false
  }
}
