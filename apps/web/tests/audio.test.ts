import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appendMono, maxSeconds, outputRate, resample } from '../src/audio/pcm'
import { encodeWav } from '../src/audio/wav'
import { transcribe, TranscriptionError } from '../src/audio/transcribe'

test('mixes channels evenly, preserving previous frames and the final partial block', () => {
  const target = new Float32Array([1, 0, 0])
  const left = new Float32Array([1, -1, 0])
  const right = new Float32Array([-1, 0, 1])
  assert.equal(appendMono([left, right], target, 1), 2)
  assert.deepEqual([...target], [1, 0, -0.5])
  assert.equal(appendMono([left], target, target.length), 0)
  assert.equal(appendMono([], target, 0), 0)
})

test('writes a PCM16 mono RIFF header and clips signed little-endian samples', async () => {
  const wav = encodeWav(new Float32Array([-2, -1, -0.5, 0, 0.5, 1, 2]))
  assert.equal(wav.type, 'audio/wav')
  const bytes = Buffer.from(await wav.arrayBuffer())
  assert.equal(bytes.length, 58)
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt32LE(4), 50)
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(bytes.readUInt32LE(16), 16)
  assert.equal(bytes.readUInt16LE(20), 1)
  assert.equal(bytes.readUInt16LE(22), 1)
  assert.equal(bytes.readUInt32LE(24), 16000)
  assert.equal(bytes.readUInt32LE(28), 32000)
  assert.equal(bytes.readUInt16LE(32), 2)
  assert.equal(bytes.readUInt16LE(34), 16)
  assert.equal(bytes.toString('ascii', 36, 40), 'data')
  assert.equal(bytes.readUInt32LE(40), 14)
  assert.deepEqual(
    Array.from({ length: 7 }, (_, i) => bytes.readInt16LE(44 + 2 * i)),
    [-32768, -32768, -16384, 0, 16384, 32767, 32767],
  )
})

for (const rate of [44100, 48000]) {
  test('preserves speech frequencies and rejects aliases at ' + rate + ' Hz', () => {
    const tone = (hz: number) =>
      Float32Array.from({ length: rate / 2 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate))
    const result = resample(tone(1000), rate)
    assert.equal(result.length, 8000)
    assert.equal(encodeWav(result).size, 16044)
    for (let i = 100; i < 7900; i++)
      assert.ok(Math.abs(result[i]! - Math.sin((2 * Math.PI * 1000 * i) / outputRate)) < 0.005)
    const high = resample(tone(11000), rate)
    assert.ok(high.subarray(100, 7900).every(value => Math.abs(value) < 0.005))
  })
}

test('caps a segment at 30 seconds and rejects empty or invalid audio', () => {
  assert.equal(maxSeconds, 30)
  const full = resample(new Float32Array(48000 * 30), 48000)
  assert.equal(encodeWav(full).size, 960044)
  assert.throws(() => resample(new Float32Array(48000 * 30 + 1), 48000))
  assert.throws(() => resample(new Float32Array(), 44100))
  assert.throws(() => encodeWav(new Float32Array()))
  assert.throws(() => encodeWav(new Float32Array([NaN])))
  assert.throws(() => encodeWav(new Float32Array(480001)))
})

const wav = encodeWav(new Float32Array([0, 0.1]))
test('ignores late success after cancellation even if fetch ignores abort', async t => {
  const old = new AbortController()
  const next = new AbortController()
  const pending = Promise.withResolvers<Response>()
  const request = t.mock.method(globalThis, 'fetch', () => pending.promise)
  const stale = transcribe(wav, 'en', old.signal)
  old.abort()
  assert.ok(request.mock.calls[0]?.arguments[1]?.signal?.aborted)
  request.mock.mockImplementation(() =>
    Promise.resolve(Response.json({ text: 'new', language: 'tr', durationMs: 5 })),
  )
  const fresh = await transcribe(wav, 'tr', next.signal)
  pending.resolve(Response.json({ text: 'old', language: 'en', durationMs: 5 }))
  await assert.rejects(stale, { name: 'AbortError' })
  assert.equal(fresh.text, 'new')
  await assert.rejects(transcribe(wav, 'tr', old.signal), { name: 'AbortError' })
  assert.equal(request.mock.callCount(), 2)
})
test('rejects incompatible responses and does not retry busy requests', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ text: '', language: 'tr', durationMs: 1 }),
  )
  const signal = new AbortController().signal
  await assert.rejects(transcribe(wav, 'en', signal), TranscriptionError)
  request.mock.mockImplementation(async () => new Response(null, { status: 429 }))
  await assert.rejects(transcribe(wav, 'en', signal), { status: 429 })
  assert.equal(request.mock.callCount(), 2)
})
