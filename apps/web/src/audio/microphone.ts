import Encoder from './encode.worker?worker'
import processorUrl from './capture.worklet.ts?worker&url'
import { maxSeconds, outputRate } from './pcm'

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

export class CaptureOverflow extends Error {}

type CaptureEvents = {
  ready: (rate: number, stop: () => void) => void
  progress: (peak: number, seconds: number) => void
  stopping: (limit: boolean) => void
}

export async function capture(stream: MediaStream, signal: AbortSignal, events: CaptureEvents) {
  signal.throwIfAborted()
  const context = new AudioContext()
  const rate = context.sampleRate
  const track = stream.getAudioTracks()[0]!
  let encoder: Worker | undefined
  let node: AudioWorkletNode | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let timer: number | undefined
  let rejectCapture: (() => void) | undefined
  const close = () => {
    clearTimeout(timer)
    if (encoder) {
      encoder.onmessage = null
      encoder.onmessageerror = null
      encoder.onerror = null
      encoder.terminate()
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
    const processor = new AudioWorkletNode(context, 'capture', { numberOfOutputs: 0 })
    node = processor
    const worker = new Encoder()
    encoder = worker
    let count = 0
    const wav = await new Promise<Blob>((resolve, reject) => {
      let stopping = false
      const failed = () => reject(new Error('Capture failed'))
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
          if (!Math.round((count * outputRate) / rate))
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
      }: MessageEvent<'ready' | Blob | { block: Float32Array; processed: number }>) => {
        if (signal.aborted) return
        if (data === 'ready') {
          clearTimeout(timer)
          if (!source || track.readyState === 'ended') return failed()
          source.connect(processor)
          timer = window.setTimeout(() => stop(true), maxSeconds * 1000)
          events.ready(rate, () => stop(false))
        } else if (data instanceof Blob) resolve(data)
        else if (!stopping) processor.port.postMessage(data.block, [data.block.buffer])
      }
      rejectCapture = failed
      signal.addEventListener('abort', failed, { once: true })
      timer = window.setTimeout(failed, 5000)
      worker.postMessage(rate)
    })
    return { wav, seconds: count / rate }
  } finally {
    signal.removeEventListener('abort', close)
    if (rejectCapture) signal.removeEventListener('abort', rejectCapture)
    track.onended = null
    close()
  }
}
