import { maxSeconds, outputRate } from './pcm'

export function encodeWav(samples: Float32Array) {
  if (!samples.length || samples.length > outputRate * maxSeconds)
    throw new RangeError('Invalid length')
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  const tag = (offset: number, name: string) =>
    new Uint8Array(bytes, offset, name.length).set(new TextEncoder().encode(name))
  tag(0, 'RIFF')
  view.setUint32(4, bytes.byteLength - 8, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, outputRate, true)
  view.setUint32(28, outputRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, bytes.byteLength - 44, true)
  samples.forEach((sample, i) => {
    if (!Number.isFinite(sample)) throw new RangeError('Invalid sample')
    const value = Math.min(1, Math.max(-1, sample))
    view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true)
  })
  return new Blob([bytes], { type: 'audio/wav' })
}
