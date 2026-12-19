import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import mjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import { Silero, modelSha256 } from './silero'
import { VadOverflow, VadPipeline } from './vad'

const modelUrl = new URL('../../../../models/local/silero_vad_16k_op15.onnx', import.meta.url)
let pipeline: VadPipeline | undefined
let lastUpdate = 0
let failed = false

async function initialize(rate: number) {
  const response = await fetch(modelUrl, { mode: 'same-origin', redirect: 'error' })
  if (!response.ok) throw new Error('Missing model')
  const bytes = await response.arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== modelSha256)
    throw new Error('Invalid model')
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = {
    wasm: new URL(wasm, self.location.href),
    mjs: new URL(mjs, self.location.href),
  }
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: ['wasm'],
  })
  pipeline = new VadPipeline(rate, new Silero(session))
}

self.onmessage = async ({ data }: MessageEvent<number | Float32Array | 'finish'>) => {
  if (failed) return
  try {
    if (typeof data === 'number') {
      await initialize(data)
      self.postMessage('ready')
      return
    }
    if (!pipeline) throw new Error('VAD not ready')
    await pipeline.push(data)
    if (failed) return
    if (data !== 'finish') self.postMessage({ block: data }, { transfer: [data.buffer] })
    if (data === 'finish' || performance.now() - lastUpdate >= 125) {
      lastUpdate = performance.now()
      self.postMessage({ stats: pipeline.stats() })
    }
    if (data === 'finish') {
      await pipeline.release()
      self.postMessage('done')
    }
  } catch (error) {
    if (failed) return
    failed = true
    try {
      await pipeline?.release()
    } finally {
      self.postMessage(error instanceof VadOverflow ? 'overflow' : 'error')
    }
  }
}
