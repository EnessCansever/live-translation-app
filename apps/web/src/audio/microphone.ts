import VadWorker from './vad.worker?worker'
import type { Segment } from './segmenter'
import type { VadStats } from './vad'
import Encoder from './encode.worker?worker'
import processorUrl from './capture.worklet.ts?worker&url'
import { maxSeconds, outputRate, segmentationSeconds } from './pcm'

export async function openMicrophone(deviceId: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  })
  const release = () => stream.getTracks().forEach(track => track.stop())
  if (signal.aborted) {
    release()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', release, { once: true })
  return stream
}

export class VadError extends Error {}
export class CaptureOverflow extends Error {}

type CaptureEvents = {
  diagnostics?: {
    segmentation?: { sessionId: number; complete: (segment: Segment, wav: Blob) => void }
    loading: () => void
    loaded: (ms: number) => void
    report: (stats: VadStats) => void
  }
  ready: (rate: number, stop: () => void) => void
  progress: (peak: number, seconds: number) => void
  stopping: (limit: boolean) => void
}

export async function capture(stream: MediaStream, signal: AbortSignal, events: CaptureEvents) {
  signal.throwIfAborted()
  const context = new AudioContext()
  const rate = context.sampleRate
  const track = stream.getAudioTracks()[0]!
  let activeWorker: Worker | undefined
  let node: AudioWorkletNode | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let timer: number | undefined
  let rejectCapture: (() => void) | undefined
  const close = () => {
    clearTimeout(timer)
    if (activeWorker) {
      activeWorker.onmessage = null
      activeWorker.onmessageerror = null
      activeWorker.onerror = null
      activeWorker.terminate()
    }
    if (node) {
      node.port.onmessage = null
      node.port.onmessageerror = null
      node.onprocessorerror = null
      node.port.close()
    }
    node?.disconnect()
    source?.disconnect()
    stream.getTracks().forEach(input => input.stop())
    if (context.state !== 'closed') void context.close()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    await Promise.all([context.resume(), context.audioWorklet.addModule(processorUrl)])
    signal.throwIfAborted()
    if (track.readyState === 'ended') throw new DOMException('Disconnected', 'NotFoundError')
    source = context.createMediaStreamSource(stream)
    const diagnostics = events.diagnostics
    const segmentation = diagnostics?.segmentation
    const processor = new AudioWorkletNode(context, 'capture', {
      numberOfOutputs: 0,
      processorOptions: { segment: !!segmentation },
    })
    node = processor
    diagnostics?.loading()
    const started = performance.now()
    const worker = diagnostics ? new VadWorker() : new Encoder()
    activeWorker = worker
    let count = 0
    const wav = await new Promise<Blob | null>((resolve, reject) => {
      let stopping = false
      const failed = () => reject(diagnostics ? new VadError() : new Error('Capture failed'))
      const stop = (limit: boolean) => {
        if (stopping) return
        stopping = true
        clearTimeout(timer)
        timer = window.setTimeout(failed, 2000)
        events.stopping(limit)
        processor.port.postMessage('stop')
      }
      track.onended = () => reject(new DOMException('Disconnected', 'NotFoundError'))
      processor.onprocessorerror = failed
      processor.port.onmessageerror = failed
      processor.port.onmessage = ({
        data,
      }: MessageEvent<
        'overflow' | 'finish' | { block: Float32Array; peak: number; count: number }
      >) => {
        if (signal.aborted) return
        if (data === 'overflow') return reject(new CaptureOverflow())
        if (data === 'finish') {
          if (!stopping) events.stopping(true)
          stopping = true
          clearTimeout(timer)
          timer = window.setTimeout(failed, 2000)
          track.stop()
          if (!diagnostics && !Math.round((count * outputRate) / rate))
            return reject(new RangeError('Empty capture'))
          worker.postMessage('finish')
          return
        }
        count = data.count
        if (!stopping) events.progress(data.peak, count / rate)
        worker.postMessage(data.block, [data.block.buffer])
      }
      worker.onerror = failed
      worker.onmessageerror = failed
      worker.onmessage = ({
        data,
      }: MessageEvent<
        | 'ready'
        | 'overflow'
        | 'error'
        | 'done'
        | Blob
        | { stats: VadStats }
        | { segment: Segment; wav: Blob }
        | { block: Float32Array }
      >) => {
        if (signal.aborted) return
        if (data === 'overflow') return reject(new CaptureOverflow())
        if (data === 'error') return failed()
        if (data === 'done') return resolve(null)
        if (data === 'ready') {
          diagnostics?.loaded(performance.now() - started)
          clearTimeout(timer)
          if (!source || track.readyState === 'ended') return failed()
          source.connect(processor)
          timer = window.setTimeout(
            () => stop(true),
            (segmentation ? segmentationSeconds : maxSeconds) * 1000,
          )
          events.ready(rate, () => stop(false))
        } else if (data instanceof Blob) resolve(data)
        else if ('segment' in data) {
          if (segmentation?.sessionId === data.segment.sessionId)
            segmentation.complete(data.segment, data.wav)
        } else if ('stats' in data) diagnostics?.report(data.stats)
        else if (!stopping) processor.port.postMessage(data.block, [data.block.buffer])
      }
      rejectCapture = failed
      signal.addEventListener('abort', failed, { once: true })
      timer = window.setTimeout(failed, diagnostics ? 20000 : 5000)
      worker.postMessage(diagnostics ? { rate, sessionId: segmentation?.sessionId } : rate)
    })
    return { wav, seconds: count / rate }
  } finally {
    signal.removeEventListener('abort', close)
    if (rejectCapture) signal.removeEventListener('abort', rejectCapture)
    track.onended = null
    close()
  }
}
