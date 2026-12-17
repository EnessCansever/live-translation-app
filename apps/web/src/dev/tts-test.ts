import './tts-test.css'

const samples = {
  en: [
    'Hello, my name is Enes. I live in Istanbul.',
    'Could you tell me about your previous work experience?',
    "Can we postpone the meeting until three o'clock tomorrow?",
    'We need approximately two weeks to complete this project.',
    'I am developing a real-time translation application.',
    'Can you hear me clearly? My internet connection is a little unstable.',
  ],
  tr: [
    "Merhaba, benim adım Enes. İstanbul'da yaşıyorum.",
    'Önceki iş deneyiminizden bahseder misiniz?',
    'Toplantıyı yarın saat üçe erteleyebilir miyiz?',
    'Bu projeyi tamamlamak için yaklaşık iki haftaya ihtiyacımız var.',
    'Gerçek zamanlı bir çeviri uygulaması geliştiriyorum.',
    'Sesimi net duyabiliyor musunuz? İnternet bağlantım biraz sıkıntılı.',
  ],
}

const lifetime = new AbortController()
const { signal } = lifetime
const synth = window.speechSynthesis
const supported = !!synth && typeof window.SpeechSynthesisUtterance === 'function'
const language = document.querySelector<HTMLSelectElement>('#language')!
const voiceList = document.querySelector<HTMLSelectElement>('#voice')!
const consent = document.querySelector<HTMLInputElement>('#confirm-remote')!
const text = document.querySelector<HTMLTextAreaElement>('#speech-text')!
const examples = document.querySelector<HTMLElement>('#examples')!
const speak = document.querySelector<HTMLButtonElement>('#speak')!
const pause = document.querySelector<HTMLButtonElement>('#pause')!
const resume = document.querySelector<HTMLButtonElement>('#resume')!
const stop = document.querySelector<HTMLButtonElement>('#stop')!
const status = document.querySelector('#playback')!
const rate = document.querySelector<HTMLInputElement>('#rate')!
const pitch = document.querySelector<HTMLInputElement>('#pitch')!
const volume = document.querySelector<HTMLInputElement>('#volume')!
const latency = document.querySelector('#latency')!
const speechTime = document.querySelector('#speech-time')!
const totalTime = document.querySelector('#elapsed')!

let voices: SpeechSynthesisVoice[] = []
let selected: SpeechSynthesisVoice | undefined
let playback: AbortController | undefined

function updateControls() {
  const busy = !!playback
  speak.disabled =
    busy || !text.value.trim() || !selected || (!selected.localService && !consent.checked)
  stop.disabled = !busy
  if (!busy) pause.disabled = resume.disabled = true
  language.disabled = busy
  voiceList.disabled = busy || !voices.length
  consent.disabled = busy
}

function selectVoice() {
  selected = voices[voiceList.selectedIndex - 1]
  consent.checked = false
  document
    .querySelector('#permission')!
    .toggleAttribute('data-required', !!selected && !selected.localService)
  const info = document.querySelector('#voice-info')!
  if (selected) {
    const service = selected.localService ? 'Local' : 'Remote'
    info.textContent = `${selected.name} · ${selected.lang} · ${service} · Default: ${selected.default ? 'Yes' : 'No'}`
  } else if (!supported) {
    info.textContent = 'Speech synthesis is not supported in this browser.'
  } else if (!voices.length) {
    info.textContent =
      'No voices available yet for this language. Try another language or check system voices.'
  } else {
    info.textContent = 'Select a voice. Remote voices require confirmation before each playback.'
  }
  updateControls()
}

const counts = Array.from(language.options, option => {
  const row = document.createElement('div')
  const label = document.createElement('dt')
  const count = document.createElement('dd')
  label.textContent = option.value
  row.append(label, count)
  document.querySelector('#inventory')!.append(row)
  return { locale: option.value.toLowerCase(), count }
})

function loadVoices() {
  const all = supported ? synth.getVoices() : []
  document.querySelector('#total')!.textContent = String(all.length)
  const matching = (locale: string) =>
    all.filter(voice => voice.lang.replace('_', '-').toLowerCase() === locale)
  for (const { locale, count } of counts) count.textContent = String(matching(locale).length)

  voices = matching(language.value.toLowerCase())
  const previous = voices.find(
    voice => voice.voiceURI === selected?.voiceURI && voice.localService === selected.localService,
  )
  const local = voices.filter(voice => voice.localService)
  const preferred = previous ?? local.find(voice => voice.default) ?? local[0]
  voiceList.replaceChildren(new Option('Choose a voice', ''))
  for (const voice of voices) {
    const service = voice.localService ? 'Local' : 'Remote'
    voiceList.add(
      new Option(
        `${service} · ${voice.name} (${voice.lang})${voice.default ? ' · Default' : ''}`,
        voice.voiceURI,
      ),
    )
  }
  voiceList.selectedIndex = preferred ? voices.indexOf(preferred) + 1 : 0
  selectVoice()
}

function changeLanguage() {
  const key = language.value === 'tr-TR' ? 'tr' : 'en'
  examples.lang = text.lang = language.value
  examples.replaceChildren(
    ...samples[key].map(sentence => {
      const button = document.createElement('button')
      button.textContent = sentence
      return button
    }),
  )
  selected = undefined
  loadVoices()
}

function milliseconds(value: number) {
  return `${value.toFixed(1)} ms`
}

function startPlayback() {
  const clicked = performance.now()
  if (!selected || playback || !text.value.trim() || (!selected.localService && !consent.checked))
    return
  const utterance = new SpeechSynthesisUtterance(text.value)
  utterance.voice = selected
  utterance.lang = selected.lang
  utterance.rate = rate.valueAsNumber
  utterance.pitch = pitch.valueAsNumber
  utterance.volume = volume.valueAsNumber
  consent.checked = false

  const session = new AbortController()
  playback = session
  const options = { signal: session.signal }
  let started: number | undefined
  let pausedAt: number | undefined
  let pauses = 0
  latency.textContent = speechTime.textContent = totalTime.textContent = '—'
  status.textContent = 'Starting…'
  updateControls()

  function measure(now: number) {
    totalTime.textContent = milliseconds(now - clicked)
    if (started !== undefined)
      speechTime.textContent = milliseconds((pausedAt ?? now) - started - pauses)
  }

  function finish(message: string) {
    measure(performance.now())
    session.abort()
    playback = undefined
    status.textContent = message
    updateControls()
  }

  utterance.addEventListener(
    'start',
    () => {
      started = performance.now()
      latency.textContent = milliseconds(started - clicked)
      status.textContent = 'Speaking'
      pause.disabled = false
    },
    options,
  )
  utterance.addEventListener(
    'pause',
    () => {
      pausedAt = performance.now()
      measure(pausedAt)
      status.textContent = 'Paused'
      pause.disabled = true
      resume.disabled = false
    },
    options,
  )
  utterance.addEventListener(
    'resume',
    () => {
      const now = performance.now()
      if (pausedAt !== undefined) pauses += now - pausedAt
      pausedAt = undefined
      measure(now)
      status.textContent = 'Speaking'
      pause.disabled = false
      resume.disabled = true
    },
    options,
  )
  utterance.addEventListener('end', () => finish('Completed'), options)
  utterance.addEventListener(
    'error',
    event => {
      if (event.error === 'canceled' || event.error === 'interrupted') finish('Canceled')
      else finish(`Playback failed (${event.error}). Check the selected voice and audio output.`)
    },
    options,
  )
  stop.addEventListener(
    'click',
    () => {
      finish('Stopped')
      synth.cancel()
      if (synth.paused) synth.resume()
    },
    options,
  )

  try {
    synth.speak(utterance)
  } catch {
    finish('Could not start playback. Try another voice.')
  }
}

function updateSettings() {
  for (const control of [rate, pitch, volume]) {
    document.querySelector(`output[for="${control.id}"]`)!.textContent =
      control.valueAsNumber.toFixed(1)
  }
}

function textChanged() {
  consent.checked = false
  updateControls()
}

document.querySelector('#support')!.textContent = supported ? 'Supported' : 'Unsupported'
status.textContent = supported ? 'Idle' : 'Playback unavailable'
if (supported) synth.addEventListener('voiceschanged', loadVoices, { signal })
language.addEventListener('change', changeLanguage, { signal })
voiceList.addEventListener('change', selectVoice, { signal })
consent.addEventListener('change', updateControls, { signal })
text.addEventListener('input', textChanged, { signal })
examples.addEventListener(
  'click',
  event => {
    if (event.target instanceof HTMLButtonElement) {
      text.value = event.target.textContent
      textChanged()
    }
  },
  { signal },
)
for (const control of [rate, pitch, volume])
  control.addEventListener('input', updateSettings, { signal })
document.querySelector('#reset-controls')!.addEventListener(
  'click',
  () => {
    for (const control of [rate, pitch, volume]) control.value = control.defaultValue
    updateSettings()
  },
  { signal },
)
speak.addEventListener('click', startPlayback, { signal })
pause.addEventListener('click', () => synth.pause(), { signal })
resume.addEventListener('click', () => synth.resume(), { signal })
changeLanguage()
updateSettings()

function dispose() {
  lifetime.abort()
  playback?.abort()
  if (playback) synth.cancel()
  text.value = ''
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
