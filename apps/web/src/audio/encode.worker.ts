import { resample } from './pcm'
import { encodeWav } from './wav'

self.onmessage = ({ data }: MessageEvent<{ samples: Float32Array; rate: number }>) => {
  try {
    self.postMessage(encodeWav(resample(data.samples, data.rate)))
  } catch {
    self.postMessage(null)
  }
}
