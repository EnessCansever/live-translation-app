import { supportedLanguageSchema } from '@live-translation/shared'
import { capture, CaptureOverflow, VadError, openMicrophone } from '../audio/microphone'
import { maxSeconds, outputRate, segmentationSeconds } from '../audio/pcm'
import { transcribe, TranscriptionError } from '../audio/transcribe'
import { waveform } from '../audio/waveform'
import { segmentHistory } from './segment-history'
import { labels as t, metrics, vadMetrics, segmentMetrics } from './microphone.en'
import './microphone-test.css'

const lifetime = new AbortController()
const { signal } = lifetime
const button = (id: string) => document.querySelector<HTMLButtonElement>('#' + id)!
const start = button('start')
const stop = button('stop')
const cancel = button('cancel')
const clear = button('clear')
const copy = button('copy')
const permission = button('permission')
const refresh = button('refresh')
const device = document.querySelector<HTMLSelectElement>('#device')!
const language = document.querySelector<HTMLSelectElement>('#language')!
const status = document.querySelector<HTMLElement>('#status')!
const clock = document.querySelector<HTMLElement>('#clock')!
const settings = document.querySelector<HTMLElement>('#settings')!
const recorder = document.querySelector<HTMLElement>('#recorder')!
const result = document.querySelector<HTMLElement>('#result')!
const wave = waveform(document.querySelector('canvas')!)
const measurements = new Map<string, HTMLElement>()
const mode = document.querySelector<HTMLSelectElement>('#mode')!
const history = segmentHistory(signal)
const automatic = () => mode.value === 'segments'
let sessionId = 0
const panel = document.querySelector<HTMLElement>('#diagnostics')!
const probability = document.querySelector<HTMLMeterElement>('#probability')!
const percent = document.querySelector<HTMLElement>('#percent')!
const devices = navigator.mediaDevices
const unsupported = !isSecureContext
  ? t.secure
  : !devices?.getUserMedia ||
      !devices.enumerateDevices ||
      !window.AudioContext ||
      !window.AudioWorkletNode ||
      !AbortSignal.any
    ? t.unsupported
    : ''

for (const element of document.querySelectorAll<HTMLElement>('[data-label]')) {
  element.textContent = t[element.dataset.label as keyof typeof t]
}
for (const [key, label] of Object.entries({ ...metrics, ...vadMetrics, ...segmentMetrics })) {
  const row = document.createElement('div')
  const name = document.createElement('dt')
  const value = document.createElement('dd')
  name.textContent = label
  row.append(name, value)
  document
    .querySelector(
      key in segmentMetrics ? '#segment-stats' : key in vadMetrics ? '#vad-stats' : '#measurements',
    )!
    .append(row)
  measurements.set(key, value)
}

let session: AbortController | undefined
let stopCapture: (() => void) | undefined
let refreshId = 0
let transcript = ''
let limit = false

function update(
  state:
    | 'idle'
    | 'requesting'
    | 'recording'
    | 'processing'
    | 'transcribing'
    | 'completed'
    | 'cancelled'
    | 'error',
  message: string,
) {
  recorder.dataset.state = state
  status.textContent =
    (limit && ['processing', 'transcribing', 'completed'].includes(state)
      ? automatic()
        ? t.sessionLimit
        : t.limit
      : '') + message
  const busy = !!session
  for (const control of [start, permission, refresh, device])
    control.disabled = busy || !!unsupported
  mode.disabled = busy || !!unsupported
  history.setBusy(busy)
  language.disabled = busy || mode.value !== 'manual' || !!unsupported
  stop.disabled = state !== 'recording'
  cancel.disabled = !busy
  cancel.textContent =
    state === 'recording'
      ? t.cancelRecording
      : state === 'transcribing'
        ? t.cancelRequest
        : t.cancel
  copy.disabled = busy || !transcript
  clear.disabled = busy || !!unsupported
}

function duration(seconds: number) {
  clock.textContent =
    seconds.toFixed(2) + ' / ' + (automatic() ? segmentationSeconds : maxSeconds) + ' s'
}

function model(state: 'unloaded' | 'loading' | 'ready' | 'error') {
  measurements.get('model')!.textContent = t[state]
}

function reset() {
  history.reset()
  limit = false
  transcript = ''
  result.removeAttribute('lang')
  result.textContent = t.placeholder
  settings.textContent = ''
  duration(0)
  for (const value of measurements.values()) value.textContent = t.unknown
  probability.value = 0
  percent.textContent = t.unknown
  model('unloaded')
  measurements.get('overloads')!.textContent = '0'
  for (const key of ['completed', 'rejected']) measurements.get(key)!.textContent = '0'
  measurements.get('state')!.textContent = t.segmentIdle
}

function measure(
  key: keyof typeof metrics | keyof typeof vadMetrics | keyof typeof segmentMetrics,
  value: number,
  unit = 'ms',
) {
  measurements.get(key)!.textContent =
    value.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + unit
}

async function listDevices() {
  const id = ++refreshId
  try {
    const inputs = (await devices.enumerateDevices()).filter(d => d.kind === 'audioinput')
    if (id !== refreshId || signal.aborted) return
    const selected = device.value
    device.replaceChildren(new Option(t.default, ''))
    for (const input of inputs) {
      if (input.deviceId && input.deviceId !== 'default')
        device.add(new Option(input.label || t.microphone + ' ' + device.length, input.deviceId))
    }
    if (selected && inputs.some(input => input.deviceId === selected)) device.value = selected
    else if (!session && (selected || !inputs.length)) update('error', t.missing)
  } catch {
    if (!session && !signal.aborted && id === refreshId) update('error', t.devicesError)
  }
}

function showSettings(track: MediaStreamTrack) {
  const info = track.getSettings()
  const parts = [track.label]
  if (info.sampleRate) parts.push(t.trackRate + ' ' + info.sampleRate + ' Hz')
  if (info.channelCount) parts.push(info.channelCount + ' ' + t.channels)
  for (const key of ['echoCancellation', 'noiseSuppression', 'autoGainControl'] as const) {
    if (info[key] !== undefined) parts.push(t[key] + ' ' + (info[key] ? t.on : t.off))
  }
  settings.textContent = parts.filter(Boolean).join(' · ')
}

function errorMessage(error: unknown) {
  if (error instanceof TranscriptionError) {
    switch (error.status) {
      case 0:
        return t.response
      case 408:
      case 504:
        return t.timeout
      case 429:
        return t.busy
      case 502:
        return t.upstream
      case 403:
        return t.network
      default:
        return t.rejected
    }
  }
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'SecurityError':
        return t.denied
      case 'NotFoundError':
      case 'OverconstrainedError':
        return t.missing
      case 'NotReadableError':
        return t.unavailable
      case 'TimeoutError':
        return t.timeout
    }
  }
  if (error instanceof CaptureOverflow) return t.overflow
  if (error instanceof RangeError) return t.invalid
  if (error instanceof SyntaxError) return t.response
  return recorder.dataset.state === 'transcribing' ? t.network : t.captureError
}

function finish() {
  if (session) model('unloaded')
  session?.abort()
  session = undefined
  stopCapture = undefined
  wave.reset()
}

async function run(checkOnly: boolean) {
  if (session || unsupported) return
  const diagnostic = mode.value !== 'manual'
  const segmenting = automatic()
  const id = ++sessionId
  const spoken = supportedLanguageSchema.parse(language.value)
  session = new AbortController()
  const current = session.signal
  const input = new AbortController()
  current.addEventListener('abort', () => input.abort(), { once: true })
  if (!checkOnly) reset()
  limit = false
  update('requesting', t.requesting)
  let stopped = 0
  try {
    const stream = await openMicrophone(device.value, input.signal)
    current.throwIfAborted()
    showSettings(stream.getAudioTracks()[0]!)
    void listDevices()
    if (checkOnly) {
      finish()
      update('idle', t.granted)
      return
    }
    const { wav, seconds } = await capture(stream, input.signal, {
      diagnostics: diagnostic
        ? {
            segmentation: segmenting
              ? {
                  sessionId: id,
                  complete(segment, wav) {
                    if (!current.aborted && id === sessionId && segment.sessionId === id) {
                      history.add(segment, wav)
                      measure('completed', segment.id, '')
                    }
                  },
                }
              : undefined,
            loading() {
              if (segmenting) measurements.get('state')!.textContent = t.loading
              model('loading')
              update('requesting', t.vadLoading)
            },
            loaded(ms) {
              model('ready')
              measure('init', ms)
            },
            report(stats) {
              if (current.aborted || id !== sessionId) return
              if (stats.segmentation) {
                const { state, current: count, completed, rejected } = stats.segmentation
                measurements.get('state')!.textContent = t[state]
                if (recorder.dataset.state === 'recording' && status.textContent !== t[state])
                  status.textContent = t[state]
                measure('current', count / outputRate, 's')
                measure('completed', completed, '')
                measure('rejected', rejected, '')
              }
              if (stats.frames) {
                probability.value = stats.probability
                percent.textContent = (100 * stats.probability).toFixed(1) + '%'
              }
              for (const key of ['mean', 'maximum', 'p95'] as const) measure(key, stats[key])
              for (const key of ['frames', 'peakBacklog'] as const) measure(key, stats[key], '')
            },
          }
        : undefined,
      ready(rate, stop) {
        measure('context', rate, 'Hz')
        stopCapture = stop
        update('recording', segmenting ? t.listening : diagnostic ? t.vadActive : t.recording)
      },
      progress(peak, seconds) {
        wave.push(peak)
        duration(seconds)
      },
      stopping(auto) {
        stopped = performance.now()
        limit = auto
        stopCapture = undefined
        update('processing', t.processing)
      },
    })
    input.abort()
    current.throwIfAborted()
    wave.reset()
    duration(seconds)
    measure('duration', seconds, 's')
    measure('processing', performance.now() - stopped)
    measure('output', outputRate, 'Hz')
    if (diagnostic) {
      finish()
      update('completed', segmenting ? t.stopped : t.vadDone)
      return
    }
    if (!wav) throw new RangeError('Missing WAV')
    measure('size', wav.size, 'B')
    update('transcribing', t.transcribing)
    const response = await transcribe(wav, spoken, current)
    current.throwIfAborted()
    measure('latency', performance.now() - stopped)
    measure('backend', response.durationMs)
    measure('http', response.roundTrip)
    transcript = response.text.trim()
    result.lang = spoken
    result.textContent = transcript || t.empty
    finish()
    update('completed', transcript ? t.completed : t.empty)
  } catch (error) {
    if (current.aborted) return
    finish()
    if (segmenting) {
      measurements.get('state')!.textContent = t.error
      measure('current', 0, 's')
    }
    if (diagnostic && error instanceof CaptureOverflow)
      measurements.get('overloads')!.textContent = '1'
    if (error instanceof VadError) model('error')
    update(
      'error',
      error instanceof VadError
        ? t.vadError
        : diagnostic && error instanceof CaptureOverflow
          ? t.vadOverflow
          : errorMessage(error),
    )
  }
}

function idleMessage() {
  return automatic() ? t.segmentIdle : mode.value === 'diagnostics' ? t.vadIdle : t.idle
}
function selectMode() {
  const manual = mode.value === 'manual'
  const segments = automatic()
  panel.hidden = manual
  document.querySelector<HTMLElement>('#manual')!.hidden = !manual
  document.querySelector<HTMLElement>('#history')!.hidden = !segments
  document.querySelector<HTMLElement>('#segment-stats')!.hidden = !segments
  document.querySelector('#estimate')!.textContent = segments ? t.segmentHint : t.estimate
  document.querySelector('#privacy')!.textContent = segments
    ? t.segmentPrivacy
    : manual
      ? t.privacy
      : t.vadPrivacy
  start.textContent = segments ? t.segmentStart : manual ? t.start : t.vadStart
  stop.textContent = segments ? t.segmentStop : manual ? t.stop : t.vadStop
  reset()
  update(unsupported ? 'error' : 'idle', unsupported || idleMessage())
}
mode.addEventListener('change', selectMode, { signal })
start.addEventListener('click', () => void run(false), { signal })
permission.addEventListener('click', () => void run(true), { signal })
refresh.addEventListener('click', listDevices, { signal })
stop.addEventListener('click', () => stopCapture?.(), { signal })
cancel.addEventListener(
  'click',
  () => {
    finish()
    if (automatic()) {
      measurements.get('state')!.textContent = t.stopped
      measure('current', 0, 's')
    }
    update('cancelled', t.cancelled)
  },
  { signal },
)
clear.addEventListener(
  'click',
  () => {
    reset()
    update('idle', idleMessage())
  },
  { signal },
)
copy.addEventListener(
  'click',
  async () => {
    const text = transcript
    let message = t.copied
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      message = t.copyError
    }
    if (!signal.aborted && !session && transcript === text) status.textContent = message
  },
  { signal },
)

device.add(new Option(t.default, ''))
selectMode()
if (!unsupported) {
  void listDevices()
  devices.addEventListener('devicechange', listDevices, { signal })
}
function dispose() {
  lifetime.abort()
  finish()
  wave.dispose()
  reset()
  device.replaceChildren()
}
window.addEventListener(
  'pagehide',
  event => {
    dispose()
    if (event.persisted)
      window.addEventListener('pageshow', () => location.reload(), { once: true })
  },
  { signal },
)
import.meta.hot?.dispose(dispose)
