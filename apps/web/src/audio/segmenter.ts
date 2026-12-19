import { frameSize } from './frames'
import { outputRate } from './pcm'

export const defaults = {
  start: 0.55,
  end: 0.35,
  preRollMs: 320,
  minimumMs: 128,
  silenceMs: 640,
  postRollMs: 160,
  maximumMs: 15000,
}

export type Segment = {
  sessionId: number
  id: number
  start: number
  end: number
  reason: 'silence' | 'maximum' | 'stop'
  delay: number
}

export type SegmentStatus = {
  state: 'listening' | 'candidate' | 'speaking' | 'ending' | 'stopped'
  current: number
  completed: number
  rejected: number
}

const frameMs = (frameSize * 1000) / outputRate
const samples = (ms: number) => Math.ceil(ms / frameMs) * frameSize

export class Segmenter {
  private readonly settings: typeof defaults
  private readonly sessionId: number
  private readonly emit: (segment: Segment, audio: Float32Array) => void
  private readonly ring: Float32Array
  private readonly maximum: number
  private state: SegmentStatus['state'] = 'listening'
  private position = 0
  private start = 0
  private onset = 0
  private lastSpeech = 0
  private previousEnd = 0
  private completed = 0
  private rejected = 0

  constructor(
    sessionId: number,
    emit: (segment: Segment, audio: Float32Array) => void,
    options: Partial<typeof defaults> = {},
  ) {
    this.settings = { ...defaults, ...options }
    const { start, end, preRollMs, minimumMs, silenceMs, postRollMs, maximumMs } = this.settings
    this.maximum = Math.floor(maximumMs / frameMs) * frameSize
    if (
      !Object.values(this.settings).every(Number.isFinite) ||
      start > 1 ||
      end < 0 ||
      start <= end ||
      preRollMs < 0 ||
      minimumMs <= 0 ||
      postRollMs < 0 ||
      postRollMs > silenceMs ||
      silenceMs <= 0 ||
      maximumMs > 15000 ||
      samples(preRollMs) + samples(minimumMs) > this.maximum ||
      samples(silenceMs) >= this.maximum
    )
      throw new RangeError('Invalid segmentation settings')
    this.sessionId = sessionId
    this.emit = emit
    // A pause may cross the length limit before we know whether speech resumes.
    this.ring = new Float32Array(this.maximum + samples(silenceMs) + frameSize)
  }

  status(): SegmentStatus {
    return {
      state: this.state,
      current:
        this.state === 'listening' || this.state === 'stopped'
          ? 0
          : Math.min(this.maximum, this.position - this.start),
      completed: this.completed,
      rejected: this.rejected,
    }
  }

  push(frame: Float32Array, probability: number) {
    if (
      this.state === 'stopped' ||
      frame.length !== frameSize ||
      !Number.isFinite(probability) ||
      probability < 0 ||
      probability > 1
    )
      throw new Error('Invalid segmentation frame')
    this.append(frame)
    const { start, end, minimumMs, preRollMs, silenceMs } = this.settings
    if (this.state === 'listening') {
      if (probability < start) return
      this.onset = this.position - frameSize
      this.start = Math.max(this.previousEnd, this.onset - samples(preRollMs))
      this.state = 'candidate'
    }
    if (this.state === 'candidate') {
      if (probability < end) {
        this.rejected++
        this.state = 'listening'
        return
      }
      if (this.position - this.onset < samples(minimumMs)) return
      this.state = 'speaking'
    }

    if (this.state === 'ending' ? probability >= start : probability >= end) {
      this.state = 'speaking'
      this.lastSpeech = this.position
      if (this.position - this.start >= this.maximum) {
        this.complete(this.start + this.maximum, 'maximum')
        this.start = this.previousEnd
      }
    } else {
      this.state = 'ending'
      if (this.position - this.lastSpeech >= samples(silenceMs)) {
        this.closeSpeech('silence')
        this.state = 'listening'
      }
    }
  }

  finish(tail: Float32Array = new Float32Array()) {
    if (this.state === 'stopped') return
    if (tail.length >= frameSize) throw new RangeError('Invalid partial frame')
    this.append(tail)
    if (this.state === 'candidate') this.rejected++
    if (this.state === 'speaking' || this.state === 'ending') this.closeSpeech('stop')
    this.cancel()
  }

  cancel() {
    this.state = 'stopped'
    this.ring.fill(0)
  }

  private append(input: Float32Array) {
    this.ring.set(input, this.position % this.ring.length)
    this.position += input.length
  }

  private closeSpeech(reason: 'silence' | 'stop') {
    // A split followed only by silence must not create a silence-only continuation.
    if (this.state === 'ending' && this.lastSpeech <= this.start) return
    const end =
      this.state === 'ending'
        ? Math.min(this.position, this.lastSpeech + samples(this.settings.postRollMs))
        : this.position
    this.complete(Math.min(end, this.start + this.maximum), reason)
  }

  private complete(end: number, reason: Segment['reason']) {
    if (end <= this.start) return
    const audio = new Float32Array(end - this.start)
    const offset = this.start % this.ring.length
    const first = Math.min(audio.length, this.ring.length - offset)
    audio.set(this.ring.subarray(offset, offset + first))
    if (first < audio.length) audio.set(this.ring.subarray(0, audio.length - first), first)
    this.previousEnd = end
    this.emit(
      {
        sessionId: this.sessionId,
        id: ++this.completed,
        start: this.start,
        end,
        reason,
        delay: this.position - this.lastSpeech,
      },
      audio,
    )
  }
}
