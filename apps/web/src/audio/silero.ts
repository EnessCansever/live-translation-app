import { Tensor } from 'onnxruntime-web/wasm'
import { frameSize } from './frames'
import { outputRate } from './pcm'

type Session = {
  run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>
  release(): Promise<void>
}

export const modelSha256 = '7ed98ddbad84ccac4cd0aeb3099049280713df825c610a8ed34543318f1b2c49'
const contextSize = 64

export class Silero {
  private readonly audio = new Float32Array(contextSize + frameSize)
  private readonly input = new Tensor('float32', this.audio, [1, this.audio.length])
  private readonly state = new Tensor('float32', new Float32Array(256), [2, 1, 128])
  private readonly sr = new Tensor('int64', BigInt64Array.of(BigInt(outputRate)), [])
  private readonly session: Session
  private busy = false
  private closed = false

  constructor(session: Session) {
    this.session = session
  }

  async predict(frame: Float32Array) {
    if (this.busy || this.closed || frame.length !== frameSize) throw new Error('Invalid VAD frame')
    this.busy = true
    try {
      this.audio.set(frame, contextSize)
      const outputs = await this.session.run({ input: this.input, state: this.state, sr: this.sr })
      try {
        const { output, stateN } = outputs
        if (
          output?.type !== 'float32' ||
          output.dims.join() !== '1,1' ||
          stateN?.type !== 'float32' ||
          stateN.dims.join() !== '2,1,128' ||
          !(output.data instanceof Float32Array) ||
          !(stateN.data instanceof Float32Array) ||
          !stateN.data.every(Number.isFinite)
        )
          throw new Error('Invalid VAD output')
        const probability = output.data[0]!
        if (!Number.isFinite(probability) || probability < 0 || probability > 1)
          throw new Error('Invalid probability')
        this.state.data.set(stateN.data)
        this.audio.copyWithin(0, frameSize)
        return probability
      } finally {
        for (const tensor of Object.values(outputs)) tensor.dispose()
      }
    } finally {
      this.busy = false
    }
  }

  async release() {
    if (this.closed) return
    this.closed = true
    this.input.dispose()
    this.state.dispose()
    this.sr.dispose()
    await this.session.release()
  }
}
