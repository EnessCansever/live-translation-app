export const maxSeconds = 30
export const segmentationSeconds = 120
export const outputRate = 16_000

export function appendMono(
  channels: Float32Array[],
  target: Float32Array,
  offset: number,
  start = 0,
  end = channels[0]?.length ?? 0,
) {
  const count = Math.min(end - start, target.length - offset)
  for (let i = 0; i < count; i++) {
    let sum = 0
    for (const channel of channels) sum += channel[start + i]!
    target[offset + i] = sum / channels.length
  }
  return count
}

export function resample(input: Float32Array, rate: number) {
  if (
    !Number.isInteger(rate) ||
    rate < 8000 ||
    rate > 192000 ||
    !input.length ||
    input.length > rate * maxSeconds
  )
    throw new RangeError('Invalid audio length or sample rate')
  if (rate === outputRate) return input
  const length = Math.round((input.length * outputRate) / rate)
  if (!length) throw new RangeError('Empty audio')
  const output = new Float32Array(length)

  const filter = lowPass(rate)
  for (let i = 0; i < length; i++) {
    output[i] = filter.sample(input, i, 0, input.length)
  }
  return output
}

function lowPass(rate: number) {
  // Windowed sinc low-pass filter. Cache the fractional phases shared by successive frames.
  const cutoff = 0.92 * Math.min(1, outputRate / rate)
  const radius = Math.ceil(14 / cutoff)
  const filters = new Map<number, Float32Array>()
  function coefficients(phase: number) {
    let filter = filters.get(phase)
    if (!filter) {
      filter = new Float32Array(radius * 2)
      let total = 0
      for (let j = 0; j < filter.length; j++) {
        const x = j - radius + 1 - phase / outputRate
        const sinc = x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x)
        filter[j] = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / radius))
        total += filter[j]!
      }
      for (let j = 0; j < filter.length; j++) filter[j] = filter[j]! / total
      filters.set(phase, filter)
    }
    return filter
  }
  function sample(input: Float32Array, index: number, origin: number, length: number) {
    // Both phase and center derive from the absolute index, with no fractional accumulation.
    const position = index * rate
    const start = Math.floor(position / outputRate) - radius + 1
    const filter = coefficients(position % outputRate)
    const end = Math.min(filter.length, length - start)
    let sum = 0
    for (let j = Math.max(0, -start); j < end; j++) sum += input[start - origin + j]! * filter[j]!
    return Math.fround(sum)
  }
  return { radius, sample }
}

export class StreamingResampler {
  private readonly rate: number
  private readonly filter: ReturnType<typeof lowPass>
  private readonly history: Float32Array
  private inputCount = 0
  private outputCount = 0
  private ended = false

  constructor(rate: number) {
    if (!Number.isInteger(rate) || rate < 8000 || rate > 192000)
      throw new RangeError('Invalid sample rate')
    this.rate = rate
    this.filter = lowPass(rate)
    this.history = new Float32Array(4 * this.filter.radius)
  }

  reset() {
    this.history.fill(0)
    this.inputCount = this.outputCount = 0
    this.ended = false
  }

  push(input: Float32Array, emit: (sample: number) => void) {
    if (this.ended) throw new Error('Resampler finalized')
    if (this.rate === outputRate) {
      for (const sample of input) emit(sample)
      this.inputCount += input.length
      this.outputCount += input.length
      return
    }
    for (let i = 0; i < input.length; i++) {
      // Mirror the ring so the entire filter window is contiguous even at wraparound.
      const size = this.history.length / 2
      const slot = this.inputCount % size
      this.history[slot] = this.history[slot + size] = input[i]!
      this.inputCount++
      // Wait for the right half of the symmetric filter, even across block boundaries.
      while (
        Math.floor((this.outputCount * this.rate) / outputRate) + this.filter.radius <
        this.inputCount
      )
        this.emitNext(emit)
    }
  }

  finish(emit: (sample: number) => void) {
    if (this.ended) return
    this.ended = true
    const length = Math.round((this.inputCount * outputRate) / this.rate)
    while (this.outputCount < length) this.emitNext(emit)
  }

  private emitNext(emit: (sample: number) => void) {
    const size = this.history.length / 2
    const origin = (Math.floor(this.inputCount / size) - 1) * size
    emit(this.filter.sample(this.history, this.outputCount++, origin, this.inputCount))
  }
}
