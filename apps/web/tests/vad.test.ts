import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Tensor, env, InferenceSession } from 'onnxruntime-web/wasm'
import { Silero, modelSha256 } from '../src/audio/silero'
import { VadPipeline, VadOverflow } from '../src/audio/vad'
import { ManualRecording } from '../src/audio/prepare'

const frame = (value = 0) => new Float32Array(512).fill(value)
function outputs(probability: number, state: number) {
  return {
    output: new Tensor('float32', Float32Array.of(probability), [1, 1]),
    stateN: new Tensor('float32', new Float32Array(256).fill(state), [2, 1, 128]),
  }
}

test('Silero preserves 64 context samples and recurrent state only within a session', async () => {
  let released = 0
  for (let session = 0; session < 2; session++) {
    let calls = 0
    const model = new Silero({
      async run({ input, state, sr }) {
        assert.ok(input && state && sr)
        assert.deepEqual(input.dims, [1, 576])
        assert.deepEqual(state.dims, [2, 1, 128])
        assert.deepEqual(sr.dims, [])
        assert.equal(sr.data[0], 16000n)
        assert.ok(state.data instanceof Float32Array && state.data.every(x => x === calls))
        assert.ok(input.data instanceof Float32Array)
        for (let i = 0; i < 64; i++) assert.equal(input.data[i], calls === 0 ? 0 : i + 448)
        calls++
        return outputs(0.25, calls)
      },
      async release() {
        released++
      },
    })
    assert.equal(await model.predict(Float32Array.from({ length: 512 }, (_, i) => i)), 0.25)
    await model.predict(frame())
    await model.release()
    await model.release()
    await assert.rejects(model.predict(frame()))
  }
  assert.equal(released, 2)
})

test('invalid probabilities, state and shapes fail and output tensors are disposed', async t => {
  for (const result of [
    outputs(-1, 0),
    outputs(2, 0),
    outputs(NaN, 0),
    outputs(0, Infinity),
    { ...outputs(0, 0), stateN: new Tensor('float32', new Float32Array(256), [256]) },
  ]) {
    const dispose = t.mock.method(result.output, 'dispose')
    const model = new Silero({
      async run() {
        return result
      },
      async release() {},
    })
    await assert.rejects(model.predict(frame()))
    assert.equal(dispose.mock.callCount(), 1)
    await model.release()
  }
})

test('concurrent blocks are serialized and the final partial frame is excluded', async () => {
  const seen: number[] = []
  let active = false
  const pipeline = new VadPipeline(16000, {
    async predict(input) {
      assert.equal(active, false)
      active = true
      await Promise.resolve()
      seen.push(input[0]!)
      active = false
      return 0.5
    },
    async release() {},
  })
  await Promise.all([
    pipeline.push(frame(1)),
    pipeline.push(frame(2)),
    pipeline.push(frame(3)),
    pipeline.push(new Float32Array(511)),
    pipeline.push('finish'),
  ])
  assert.deepEqual(seen, [1, 2, 3])
  assert.equal(pipeline.stats().frames, 3)
  assert.equal(pipeline.stats().backlog, 0)
  await assert.rejects(pipeline.push(frame()))
  await pipeline.release()
})

test('bounded queue rejects overload and cancellation discards queued frames', async () => {
  const gate = Promise.withResolvers<number>()
  let predictions = 0
  let released = 0
  const pipeline = new VadPipeline(16000, {
    predict() {
      predictions++
      return gate.promise
    },
    async release() {
      released++
    },
  })
  const pending = Array.from({ length: 9 }, () => pipeline.push(frame()))
  assert.equal(pipeline.stats().backlog, 8)
  await assert.rejects(pipeline.push(frame()), VadOverflow)
  const cancelled = pipeline.release()
  gate.resolve(0)
  await Promise.all([...pending, cancelled])
  await pipeline.release()
  assert.equal(predictions, 1)
  assert.equal(released, 1)
  await assert.rejects(pipeline.push(frame()))
})

test('inference exceptions stop processing and allow a clean new session', async () => {
  let released = 0
  const failure = new VadPipeline(48000, {
    async predict() {
      throw new Error('test failure')
    },
    async release() {
      released++
    },
  })
  await assert.rejects(failure.push(new Float32Array(3200)), /test failure/)
  await assert.rejects(failure.push(frame()))
  await failure.release()
  assert.equal(released, 1)
  const next = new VadPipeline(48000, {
    async predict() {
      return 0.4
    },
    async release() {},
  })
  await next.push(new Float32Array(1536))
  await next.push('finish')
  assert.equal(next.stats().frames, 1)
  await next.release()
})

test('manual recording preserves the partial frame without initializing VAD', () => {
  const manual = new ManualRecording(16000)
  manual.push(new Float32Array(513))
  assert.equal(manual.finish().size, 44 + 513 * 2)
})

const modelFile = new URL('../../../models/local/silero_vad_16k_op15.onnx', import.meta.url)
test(
  'local v6.2 model runs on silence and starts fresh',
  { skip: !existsSync(modelFile) },
  async () => {
    const bytes = readFileSync(modelFile)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), modelSha256)
    env.wasm.numThreads = 1
    const first: number[] = []
    for (let run = 0; run < 2; run++) {
      const session = await InferenceSession.create(bytes, { executionProviders: ['wasm'] })
      const model = new Silero(session)
      try {
        first.push(await model.predict(frame()))
        await model.predict(frame())
      } finally {
        await model.release()
      }
    }
    assert.equal(first[0], first[1])
  },
)
