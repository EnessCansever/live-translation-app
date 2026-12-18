export const maxSeconds = 30
export const outputRate = 16_000

export function appendMono(channels: Float32Array[], target: Float32Array, offset: number) {
  const count = Math.min(channels[0]?.length ?? 0, target.length - offset)
  for (let i = 0; i < count; i++) {
    let sum = 0
    for (const channel of channels) sum += channel[i]!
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

  // Windowed sinc low-pass filter. Cache the fractional phases shared by successive frames.
  const cutoff = 0.92 * Math.min(1, outputRate / rate)
  const radius = Math.ceil(14 / cutoff)
  const filters = new Map<number, Float32Array>()
  for (let i = 0; i < length; i++) {
    const center = Math.floor((i * rate) / outputRate)
    const phase = (i * rate) % outputRate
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
    const start = center - radius + 1
    let sum = 0
    const end = Math.min(filter.length, input.length - start)
    for (let j = Math.max(0, -start); j < end; j++) sum += input[start + j]! * filter[j]!
    output[i] = sum
  }
  return output
}
