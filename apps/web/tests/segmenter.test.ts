import assert from 'node:assert/strict'
import { test } from 'node:test'
import { frameSize } from '../src/audio/frames'
import { Segmenter, type Segment } from '../src/audio/segmenter'
import { VadPipeline, VadOverflow } from '../src/audio/vad'

function session(id = 1) {
  const clips: Segment[] = []
  const segmenter = new Segmenter(id, (segment, audio) => {
    assert.equal(segment.id, clips.length + 1)
    assert.equal(segment.sessionId, id)
    assert.ok(segment.start >= (clips.at(-1)?.end ?? 0))
    assert.ok(audio.length > 0 && audio.length <= 240000)
    assert.equal(audio.length, segment.end - segment.start)
    assert.ok(audio.every((sample, index) => sample === segment.start + index + 1))
    clips.push(segment)
  })
  let sample = 0
  function pcm(length = frameSize) {
    return Float32Array.from({ length }, () => ++sample)
  }
  function feed(probability: number, frames = 1) {
    for (let i = 0; i < frames; i++) segmenter.push(pcm(), probability)
  }
  return { segmenter, clips, feed, pcm }
}

test('two minutes below start stay idle, then a short word keeps exact pre-roll and post-roll', () => {
  const { segmenter, feed, clips } = session()
  feed(0, 3750)
  feed(0.54, 10)
  assert.equal(segmenter.status().state, 'listening')
  assert.equal(clips.length, 0)
  feed(0.55, 4)
  assert.equal(segmenter.status().state, 'speaking')
  feed(0.34, 19)
  assert.equal(segmenter.status().state, 'ending')
  assert.equal(clips.length, 0)
  feed(0)
  assert.deepEqual(clips, [
    { id: 1, sessionId: 1, start: 3750 * 512, end: 3769 * 512, delay: 20 * 512, reason: 'silence' },
  ])
  assert.equal(segmenter.status().state, 'listening')
})

test('short candidates are rejected and hysteresis prevents oscillating state', () => {
  const { segmenter, feed, clips } = session()
  feed(0.9, 3)
  feed(0)
  feed(0.54, 8)
  assert.equal(segmenter.status().rejected, 1)
  assert.equal(clips.length, 0)
  feed(0.6)
  feed(0.35, 3)
  feed(0.5, 6)
  assert.equal(segmenter.status().state, 'speaking')
  feed(0.2)
  feed(0.54, 18)
  assert.equal(segmenter.status().state, 'ending')
  feed(0.55)
  assert.equal(segmenter.status().state, 'speaking')
  feed(0, 20)
  assert.equal(clips.length, 1)
  feed(0.95, 2)
  segmenter.finish()
  assert.equal(segmenter.status().rejected, 2)
})

test('continuous speech splits without gaps, repeats or a minimum duration on continuation', () => {
  const { segmenter, feed, clips, pcm } = session(14)
  feed(1, 468 * 3 + 1)
  segmenter.finish(pcm(127))
  segmenter.finish()
  assert.deepEqual(
    clips.map(c => c.end - c.start),
    [239616, 239616, 239616, 639],
  )
  assert.deepEqual(
    clips.map(c => c.reason),
    ['maximum', 'maximum', 'maximum', 'stop'],
  )
  assert.equal(clips.at(-1)?.end, (468 * 3 + 1) * 512 + 127)
  assert.equal(segmenter.status().state, 'stopped')
})

test('silence across a forced boundary never becomes a standalone clip', () => {
  const { segmenter, feed, clips } = session()
  feed(1, 468)
  feed(0, 20)
  assert.equal(clips.length, 1)
  feed(1, 4)
  feed(0, 20)
  assert.equal(clips[1]?.start, 478 * 512)
  segmenter.finish()
  assert.equal(clips.length, 2)
})

test('a pause crossing the cap preserves all samples if speech resumes', () => {
  const { segmenter, feed, clips } = session()
  feed(1, 464)
  feed(0, 19)
  feed(1, 4)
  segmenter.finish()
  assert.deepEqual(
    clips.map(c => [c.start, c.end]),
    [
      [0, 468 * 512],
      [468 * 512, 487 * 512],
    ],
  )
})

test('stop uses only available audio, cancel discards pending audio, new sessions start fresh', () => {
  for (const gap of [0, 2, 12]) {
    const { feed, segmenter, clips } = session()
    feed(1, 4)
    feed(0, gap)
    segmenter.finish()
    assert.equal(clips[0]?.end, (4 + Math.min(5, gap)) * 512)
    assert.equal(clips[0]?.delay, gap * 512)
  }
  const cancelled = session(2)
  cancelled.feed(1, 12)
  cancelled.segmenter.cancel()
  cancelled.segmenter.finish()
  assert.equal(cancelled.clips.length, 0)
  assert.throws(() => cancelled.feed(1))
  const next = session(3)
  next.feed(1, 4)
  next.segmenter.finish()
  assert.equal(next.clips[0]?.start, 0)
})

test('custom timing rounds up to frames except for the hard cap', () => {
  const clips: Segment[] = []
  const s = new Segmenter(1, clip => clips.push(clip), {
    minimumMs: 33,
    silenceMs: 65,
    postRollMs: 32,
    preRollMs: 0,
    maximumMs: 161,
  })
  const frame = new Float32Array(512)
  s.push(frame, 1)
  assert.equal(s.status().state, 'candidate')
  s.push(frame, 1)
  for (let i = 0; i < 3; i++) s.push(frame, 0)
  assert.equal(clips[0]?.end, 1536)
  assert.equal(clips[0]?.delay, 1536)
  assert.throws(() => new Segmenter(1, () => {}, { end: 0.6 }))
})

test('overload releases pending inference, next session drains in order including valid tail', async () => {
  const gate = Promise.withResolvers<number>()
  const cancelled = session()
  const stalled = new VadPipeline(
    16000,
    { predict: () => gate.promise, async release() {} },
    cancelled.segmenter,
  )
  const jobs = Array.from({ length: 9 }, () => stalled.push(cancelled.pcm()))
  await assert.rejects(stalled.push(cancelled.pcm()), VadOverflow)
  const closing = stalled.release()
  gate.resolve(1)
  await Promise.all([...jobs, closing])
  assert.equal(cancelled.clips.length, 0)
  const { segmenter, pcm, clips } = session(2)
  const next = new VadPipeline(
    16000,
    {
      async predict() {
        return 1
      },
      async release() {},
    },
    segmenter,
  )
  await next.push(pcm(4 * 512 + 31))
  await next.push('finish')
  assert.equal(clips[0]?.end, 4 * 512 + 31)
  await next.release()
})

test('segmentation pipeline allows 120 seconds and still enforces its bound', async () => {
  const s = new Segmenter(1, () => assert.fail('unexpected segment'))
  const pipeline = new VadPipeline(
    16000,
    {
      async predict() {
        return 0
      },
      async release() {},
    },
    s,
  )
  const block = new Float32Array(1024)
  for (let i = 0; i < 1875; i++) await pipeline.push(block)
  assert.equal(pipeline.stats().frames, 3750)
  await assert.rejects(pipeline.push(block), VadOverflow)
  await pipeline.release()
})
