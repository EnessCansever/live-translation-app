import './translation-test.css'

const examples = {
  tr: [
    "Merhaba, benim adım Enes. İstanbul'da yaşıyorum.",
    'Toplantıyı yarın saat üçe erteleyebilir miyiz?',
    'Bu projeyi tamamlamak için yaklaşık iki haftaya ihtiyacımız var.',
    'Şu anda farklı dilleri konuşan insanların birbirleriyle anlık olarak iletişim kurabilmesini sağlayacak bir web uygulaması geliştiriyorum.',
    'Bugün ilk yapay zekâ testimi gerçekleştirdim.',
    '11 saniyelik İngilizce konuşmayı sadece 807 milisaniyede metne dönüştürdüm.',
    'Amacım ben Türkçe konuşurken karşımdaki kişinin beni İngilizce duyması.',
    'Hem de tek kuruş API ücreti ödemeden.',
    'Yazılım geliştirme üzerine çalışıyorum.',
  ],
  en: [
    'Hello, my name is Enes. I live in Istanbul.',
    "Can we postpone the meeting until three o'clock tomorrow?",
    'We need approximately two weeks to complete this project.',
    'Could you explain the technical architecture of your application?',
    'What are your salary expectations for this position?',
    'Can you hear me clearly? My internet connection is a little unstable.',
    'I am developing a real-time multilingual communication platform.',
    'Could you tell me about your previous work experience?',
  ],
}

type Language = keyof typeof examples
type Pair = { sourceLanguage: Language; targetLanguage: Language }
type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable'
type Translator = {
  translate(text: string): Promise<string>
  destroy(): void
}
type TranslatorAPI = {
  availability(pair: Pair): Promise<Availability>
  create(
    options: Pair & { signal: AbortSignal; monitor(target: EventTarget): void },
  ): Promise<Translator>
}

const api = (window as Window & { Translator?: TranslatorAPI }).Translator
const supported = typeof api?.availability === 'function' && typeof api.create === 'function'
const languages = { tr: 'Turkish', en: 'English' }
const states = {
  available: 'Available',
  downloadable: 'Downloadable',
  downloading: 'Downloading',
  unavailable: 'Unavailable',
}
const lifetime = new AbortController()
const { signal } = lifetime
const direction = document.querySelector<HTMLSelectElement>('#direction')!
const source = document.querySelector<HTMLTextAreaElement>('#source')!
const result = document.querySelector<HTMLTextAreaElement>('#result')!
const translate = document.querySelector<HTMLButtonElement>('#translate')!
const copy = document.querySelector<HTMLButtonElement>('#copy')!
const message = document.querySelector('#message')!
const duration = document.querySelector('#duration')!
const presets = document.querySelector<HTMLElement>('#examples')!
const translators = new Map<Language, Translator>()
let selected: Language = 'tr'
let translating = false

function elapsed(start: number) {
  return `${(performance.now() - start).toFixed(1)} ms`
}

function updateControls() {
  translate.disabled = translating || !translators.has(selected) || !source.value.trim()
  copy.disabled = !result.value
}

function resetResult() {
  result.value = ''
  duration.textContent = 'Translation · — ms'
  document.querySelector('#count')!.textContent = `${[...source.value].length} characters`
  if (!window.isSecureContext) message.textContent = 'Open this page on localhost or HTTPS.'
  else if (!supported) message.textContent = 'This browser does not support the Translator API.'
  else if (!translators.has(selected))
    message.textContent = 'Translation requires a ready model for this direction.'
  else message.textContent = source.value.trim() ? '' : 'Enter text or choose an example.'
  updateControls()
}

async function setupModel(pair: Pair) {
  const { sourceLanguage, targetLanguage } = pair
  const label = `${languages[sourceLanguage]} → ${languages[targetLanguage]}`
  direction.add(new Option(label, sourceLanguage))
  const template = document.querySelector<HTMLTemplateElement>('#model')!
  const row = template.content.cloneNode(true) as DocumentFragment
  const button = row.querySelector('button')!
  const status = row.querySelector('span')!
  const progress = document.createElement('progress')
  row.querySelector('strong')!.textContent = label
  button.setAttribute('aria-label', `Initialize ${label}`)
  progress.setAttribute('aria-label', `Download progress for ${label}`)
  document.querySelector('#models')!.append(row)
  status.textContent = 'Unavailable'
  if (!window.isSecureContext || !supported || !api) return

  status.textContent = 'Checking…'
  try {
    const state = await api.availability(pair)
    status.textContent = states[state]
    if (state === 'unavailable' || signal.aborted) return
  } catch {
    status.textContent = 'Availability check failed. Reload to retry.'
    return
  }

  button.disabled = false
  button.addEventListener(
    'click',
    async () => {
      button.disabled = true
      status.textContent = 'Initializing…'
      progress.removeAttribute('value')
      status.after(progress)
      const start = performance.now()
      try {
        const translator = await api.create({
          ...pair,
          signal,
          monitor(target) {
            target.addEventListener(
              'downloadprogress',
              event => {
                if (!(event instanceof ProgressEvent)) return
                progress.value = event.loaded
                status.textContent = `Downloading · ${Math.round(event.loaded * 100)}%`
              },
              { signal },
            )
          },
        })
        if (signal.aborted) return
        translators.set(sourceLanguage, translator)
        status.textContent = `Initialized in ${elapsed(start)}`
        button.textContent = 'Ready'
        if (selected === sourceLanguage) resetResult()
      } catch (error) {
        status.textContent =
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Permission denied. Check browser permissions.'
            : 'Initialization failed. Check model support and connectivity.'
        button.textContent = 'Retry'
        button.disabled = false
      } finally {
        progress.remove()
      }
    },
    { signal },
  )
}

function setDirection(language: Language, text = '') {
  selected = language
  direction.value = language
  source.lang = selected
  const target = selected === 'tr' ? 'en' : 'tr'
  result.lang = target
  document.querySelector('#from')!.textContent = languages[selected]
  document.querySelector('#to')!.textContent = languages[target]
  source.value = text
  presets.lang = selected
  presets.replaceChildren(
    ...examples[selected].map(sentence => {
      const button = document.createElement('button')
      button.textContent = sentence
      return button
    }),
  )
  resetResult()
}

async function translateText() {
  const translator = translators.get(selected)
  const text = source.value
  if (!translator || translating || !text.trim()) return
  translating = true
  resetResult()
  message.textContent = 'Translating…'
  const start = performance.now()
  try {
    const output = await translator.translate(text)
    const time = elapsed(start)
    if (signal.aborted || translator !== translators.get(selected) || text !== source.value) return
    result.value = output
    duration.textContent = `Translation · ${time}`
    message.textContent = output ? 'Translation complete.' : 'No translation returned.'
  } catch {
    if (translator === translators.get(selected) && text === source.value) {
      message.textContent = 'Translation failed. Try again or reload the page.'
    }
  } finally {
    translating = false
    updateControls()
  }
}

document.querySelector('#support')!.textContent = supported ? 'Supported' : 'Unsupported'
document.querySelector('#secure')!.textContent = window.isSecureContext ? 'Yes' : 'No'
void setupModel({ sourceLanguage: 'tr', targetLanguage: 'en' })
void setupModel({ sourceLanguage: 'en', targetLanguage: 'tr' })
setDirection('tr')

direction.addEventListener('change', () => setDirection(direction.value as Language), { signal })
document.querySelector('#swap')!.addEventListener(
  'click',
  () => {
    setDirection(selected === 'tr' ? 'en' : 'tr', result.value || source.value)
  },
  { signal },
)
presets.addEventListener(
  'click',
  event => {
    if (event.target instanceof HTMLButtonElement) {
      source.value = event.target.textContent
      resetResult()
    }
  },
  { signal },
)
source.addEventListener('input', resetResult, { signal })
translate.addEventListener('click', translateText, { signal })
document.querySelector('#clear')!.addEventListener(
  'click',
  () => {
    source.value = ''
    resetResult()
    source.focus()
  },
  { signal },
)
copy.addEventListener(
  'click',
  async () => {
    try {
      await navigator.clipboard.writeText(result.value)
      message.textContent = 'Translation copied.'
    } catch {
      message.textContent = 'Copy failed. Select the translation and copy it manually.'
      result.select()
    }
  },
  { signal },
)

function dispose() {
  for (const translator of translators.values()) translator.destroy()
  translators.clear()
  lifetime.abort()
  source.value = result.value = ''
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
