import processorUrl from './capture.worklet.ts?worker&url'
import { maxSeconds } from './pcm'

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
  let node: AudioWorkletNode | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let timer: number | undefined
  let rejectCapture: (() => void) | undefined
  const close = () => {
    clearTimeout(timer)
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
    const samples = await new Promise<Float32Array>((resolve, reject) => {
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
      processor.port.onmessage = ({ data }) => {
        if (data instanceof Float32Array) {
          if (!stopping) events.stopping(true)
          resolve(data)
        } else if (!stopping) events.progress(data.peak, data.count / rate)
      }
      rejectCapture = failed
      signal.addEventListener('abort', failed, { once: true })
      source!.connect(processor)
      timer = window.setTimeout(() => stop(true), maxSeconds * 1000)
      events.ready(rate, () => stop(false))
    })
    return { samples, rate }
  } finally {
    signal.removeEventListener('abort', close)
    if (rejectCapture) signal.removeEventListener('abort', rejectCapture)
    track.onended = null
    close()
  }
}
