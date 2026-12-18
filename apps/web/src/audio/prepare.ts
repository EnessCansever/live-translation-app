import Encoder from './encode.worker?worker'

export async function prepareAudio(samples: Float32Array, rate: number, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!samples.length) throw new RangeError('Empty capture')
  const encoder = new Encoder()
  let cancel: () => void
  try {
    return await new Promise<Blob>((resolve, reject) => {
      cancel = () => reject(signal.reason)
      signal.addEventListener('abort', cancel, { once: true })
      encoder.onerror = () => reject(new Error('Audio encoder failed'))
      encoder.onmessage = ({ data }: MessageEvent<Blob | null>) => {
        if (data) resolve(data)
        else reject(new RangeError('Invalid audio'))
      }
      encoder.postMessage({ samples, rate }, [samples.buffer])
    })
  } finally {
    signal.removeEventListener('abort', cancel!)
    encoder.terminate()
  }
}
