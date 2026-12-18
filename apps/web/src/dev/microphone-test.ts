import { supportedLanguageSchema } from '@live-translation/shared'
import { capture, openMicrophone } from '../audio/microphone'
import { maxSeconds, outputRate } from '../audio/pcm'
import { transcribe, TranscriptionError } from '../audio/transcribe'
import { prepareAudio } from '../audio/prepare'
import { waveform } from '../audio/waveform'
import { labels as t, metrics } from './microphone.en'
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
for (const [key, label] of Object.entries(metrics)) {
  const row = document.createElement('div')
  const name = document.createElement('dt')
  const value = document.createElement('dd')
  name.textContent = label
  row.append(name, value)
  document.querySelector('dl')!.append(row)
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
    (limit && ['processing', 'transcribing', 'completed'].includes(state) ? t.limit : '') + message
  const busy = !!session
  for (const control of [start, permission, refresh, device, language])
    control.disabled = busy || !!unsupported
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
  clock.textContent = seconds.toFixed(2) + ' / ' + maxSeconds + ' s'
}

function reset() {
  limit = false
  transcript = ''
  result.removeAttribute('lang')
  result.textContent = t.placeholder
  settings.textContent = ''
  duration(0)
  for (const value of measurements.values()) value.textContent = t.unknown
}

function measure(key: keyof typeof metrics, value: number, unit = 'ms') {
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
  if (error instanceof RangeError) return t.invalid
  if (error instanceof SyntaxError) return t.response
  return recorder.dataset.state === 'transcribing' ? t.network : t.captureError
}

function finish() {
  session?.abort()
  session = undefined
  stopCapture = undefined
  wave.reset()
}

async function run(checkOnly: boolean) {
  if (session || unsupported) return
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
    const { samples, rate } = await capture(stream, input.signal, {
      ready(rate, stop) {
        measure('context', rate, 'Hz')
        stopCapture = stop
        update('recording', t.recording)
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
    duration(samples.length / rate)
    measure('duration', samples.length / rate, 's')
    const wav = await prepareAudio(samples, rate, current)
    current.throwIfAborted()
    measure('processing', performance.now() - stopped)
    measure('output', outputRate, 'Hz')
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
    update('error', errorMessage(error))
  }
}

start.addEventListener('click', () => void run(false), { signal })
permission.addEventListener('click', () => void run(true), { signal })
refresh.addEventListener('click', listDevices, { signal })
stop.addEventListener('click', () => stopCapture?.(), { signal })
cancel.addEventListener(
  'click',
  () => {
    finish()
    update('cancelled', t.cancelled)
  },
  { signal },
)
clear.addEventListener(
  'click',
  () => {
    reset()
    update('idle', t.idle)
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
reset()
update(unsupported ? 'error' : 'idle', unsupported || t.idle)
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
