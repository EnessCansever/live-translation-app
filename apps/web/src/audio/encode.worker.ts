import { ManualRecording } from './prepare'

let recording: ManualRecording
self.onmessage = ({ data }: MessageEvent<number | Float32Array | 'finish'>) => {
  if (typeof data === 'number') {
    recording = new ManualRecording(data)
    self.postMessage('ready')
  } else if (data === 'finish') {
    self.postMessage(recording.finish())
  } else {
    const processed = recording.push(data)
    self.postMessage({ block: data, processed }, { transfer: [data.buffer] })
  }
}
