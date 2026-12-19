import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PcmFrames } from '../src/audio/frames'
import { outputRate, resample, StreamingResampler } from '../src/audio/pcm'
import { ManualRecording } from '../src/audio/prepare'
import { encodeWav } from '../src/audio/wav'

function chunks(input: Float32Array, push: (chunk: Float32Array) => void) {
  const sizes = [1, 7, 513, 32, 129, 1024, 3, 2047, 441, 128]
  let offset = 0
  let i = 0
  while (offset < input.length) {
    const size = sizes[i++ % sizes.length]!
    push(input.subarray(offset, offset + size))
    offset += size
  }
}

for (const rate of [48000, 44100, 16000]) {
  test('irregular ' + rate + ' Hz chunks preserve every sample and the final WAV', async () => {
    const input = Float32Array.from({ length: rate + 137 }, (_, i) =>
      i % 1024 === 0 ? 1 : 0.5 * Math.sin((2 * Math.PI * 3701 * i) / rate),
    )
    const stream = new StreamingResampler(rate)
    const recording = new ManualRecording(rate)
    const expected = resample(input, rate)
    const actual = new Float32Array(expected.length)
    let count = 0
    let framed = 0
    const emit = (sample: number) => {
      actual[count++] = sample
    }
    chunks(input, block => {
      stream.push(block, emit)
      framed = recording.push(block)
      assert.equal(framed, Math.floor(count / 512) * 512)
    })
    assert.ok(framed > 0)
    stream.finish(emit)
    stream.finish(emit)
    assert.equal(count, Math.round((input.length * outputRate) / rate))
    // Both paths accumulate each dot product in the same order before Float32 rounding.
    assert.ok(actual.every((value, i) => value === expected[i]))
    const wav = recording.finish()
    assert.equal(wav.size, 44 + count * 2)
    assert.ok(
      Buffer.from(await wav.arrayBuffer()).equals(
        Buffer.from(await encodeWav(expected).arrayBuffer()),
      ),
    )
    assert.throws(() => stream.push(input, emit))
  })

  test('no sample drift or nonzero output over 120 seconds of silence at ' + rate, () => {
    const stream = new StreamingResampler(rate)
    const block = new Float32Array(997)
    let count = 0
    let nonzero = false
    const emit = (value: number) => {
      count++
      if (value !== 0) nonzero = true
    }
    const length = rate * 120 + 31
    for (let i = 0; i < length; i += block.length) stream.push(block.subarray(0, length - i), emit)
    stream.finish(emit)
    assert.equal(count, Math.round((length * outputRate) / rate))
    assert.equal(nonzero, false)
  })
}

test('continuous low pass rejects a tone above Nyquist across chunk boundaries', () => {
  for (const rate of [44100, 48000]) {
    const input = Float32Array.from({ length: rate }, (_, i) =>
      Math.sin((2 * Math.PI * 11000 * i) / rate),
    )
    const stream = new StreamingResampler(rate)
    const out: number[] = []
    const emit = (v: number) => out.push(v)
    chunks(input, chunk => stream.push(chunk, emit))
    stream.finish(emit)
    assert.ok(out.slice(100, -100).every(v => Math.abs(v) < 0.005))
  }
})

test('frames are consecutive, borrowed, zero-padded only at finish and resettable', () => {
  const validCounts: number[] = []
  let index = 0
  const frames = new PcmFrames((frame, valid) => {
    validCounts.push(valid)
    assert.equal(frame.length, 512)
    for (let i = 0; i < valid; i++) assert.equal(frame[i], ++index)
    assert.ok(frame.subarray(valid).every(v => v === 0))
  })
  frames.write(-1)
  frames.reset()
  chunks(
    Float32Array.from({ length: 1063 }, (_, i) => i + 1),
    block => block.forEach(frames.write),
  )
  assert.deepEqual(validCounts, [512, 512])
  frames.finish()
  frames.finish()
  assert.deepEqual(validCounts, [512, 512, 39])
  assert.throws(() => frames.write(1))
  frames.reset()
  for (let i = 0; i < 512; i++) frames.write(1064 + i)
  frames.finish()
  assert.deepEqual(validCounts, [512, 512, 39, 512])
})

test('cancel and reset discard history, phase and pending samples', () => {
  const stream = new StreamingResampler(44100)
  for (let i = 0; i < 3; i++) {
    stream.push(new Float32Array(169).fill(1), () => {})
    stream.reset()
    const out: number[] = []
    const emit = (v: number) => out.push(v)
    stream.push(new Float32Array(441), emit)
    stream.finish(emit)
    assert.ok(out.length === 160 && out.every(v => v === 0))
    stream.reset()
    stream.finish(() => assert.fail('Empty stream emitted audio'))
    stream.reset()
  }
})

test('manual recording accepts 30 seconds and rejects excess or empty input', () => {
  const recording = new ManualRecording(16000)
  recording.push(new Float32Array(480000))
  assert.equal(recording.finish().size, 960044)
  const excess = new ManualRecording(16000)
  excess.push(new Float32Array(480001))
  assert.throws(() => excess.finish(), RangeError)
  assert.throws(() => new ManualRecording(16000).finish(), RangeError)
})
