import assert from 'node:assert/strict'
import { test } from 'node:test'

type Chunk = { block: Float32Array; count: number; peak: number }
type Message = Chunk | 'finish' | 'overflow'

class TestProcessor {
  messages: Message[] = []
  port = {
    onmessage: (() => {}) as (event: { data: Float32Array | string }) => void,
    postMessage: (data: Message, transfer: ArrayBuffer[] = []) => {
      this.messages.push(structuredClone(data, { transfer }))
    },
  }
}

test('the worklet streams bounded blocks, flushes once and fails closed on overflow', async () => {
  let Capture!: new () => TestProcessor & { process(inputs: Float32Array[][]): boolean }
  Object.assign(globalThis, {
    AudioWorkletProcessor: TestProcessor,
    sampleRate: 48000,
    registerProcessor: (_name: string, processor: typeof Capture) => {
      Capture = processor
    },
  })
  try {
    await import('../src/audio/capture.worklet')
    const stalled = new Capture()
    const quantum = [[new Float32Array(128)]]
    for (let i = 0; i < 128; i++) assert.equal(stalled.process(quantum), true)
    assert.equal(stalled.messages.length, 16)
    assert.equal(stalled.process(quantum), false)
    assert.equal(stalled.messages.at(-1), 'overflow')
    stalled.port.onmessage({ data: 'stop' })
    assert.equal(stalled.messages.length, 17)

    const capture = new Capture()
    let sent = 0
    let received = 0
    const consume = (chunk: Chunk) => {
      for (const sample of chunk.block) assert.equal(sample, ++received)
      assert.equal(received, chunk.count)
      capture.port.onmessage({ data: chunk.block })
    }
    for (let i = 0; i < 100; i++) {
      const block = Float32Array.from({ length: 373 }, () => ++sent)
      capture.process([[block]])
      const next = capture.messages.shift()
      if (next && typeof next !== 'string') consume(next)
    }
    assert.ok(received > 0 && received < sent)
    capture.port.onmessage({ data: 'stop' })
    const last = capture.messages.shift()
    assert.ok(last && typeof last !== 'string')
    consume(last)
    assert.equal(received, sent)
    capture.port.onmessage({ data: 'stop' })
    assert.deepEqual(capture.messages, ['finish'])
  } finally {
    for (const key of ['AudioWorkletProcessor', 'sampleRate', 'registerProcessor'])
      Reflect.deleteProperty(globalThis, key)
  }
})
