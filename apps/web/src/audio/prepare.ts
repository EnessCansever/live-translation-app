import { PcmFrames } from './frames'
import { maxSeconds, outputRate, StreamingResampler } from './pcm'
import { encodeWav } from './wav'

export class ManualRecording {
  private readonly resampler: StreamingResampler
  private readonly samples = new Float32Array(outputRate * maxSeconds)
  private length = 0
  private readonly frames = new PcmFrames((frame, valid) => {
    this.samples.set(valid === frame.length ? frame : frame.subarray(0, valid), this.length)
    this.length += valid
  })

  constructor(rate: number) {
    this.resampler = new StreamingResampler(rate)
  }

  push(input: Float32Array) {
    this.resampler.push(input, this.frames.write)
    return this.length
  }

  finish() {
    this.resampler.finish(this.frames.write)
    this.frames.finish()
    return encodeWav(this.samples.subarray(0, this.length))
  }
}
