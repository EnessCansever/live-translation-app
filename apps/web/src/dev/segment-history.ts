import { outputRate } from '../audio/pcm'
import type { Segment } from '../audio/segmenter'
import { labels as t } from './microphone.en'

const seconds = (samples: number) => (samples / outputRate).toFixed(3) + ' s'

export function segmentHistory(signal: AbortSignal) {
  const list = document.querySelector<HTMLOListElement>('#segments')!
  const clear = document.querySelector<HTMLButtonElement>('#clear-history')!
  const status = document.querySelector<HTMLElement>('#playback-status')!
  let active: { audio: HTMLAudioElement; button: HTMLButtonElement } | undefined
  let busy = false

  function stop() {
    if (!active) return
    const { audio, button } = active
    active = undefined
    audio.onended = audio.onerror = null
    audio.pause()
    URL.revokeObjectURL(audio.src)
    audio.removeAttribute('src')
    audio.load()
    button.textContent = t.play
  }

  function reset() {
    stop()
    list.replaceChildren()
    clear.disabled = true
    status.textContent = ''
  }
  clear.addEventListener('click', reset, { signal })
  signal.addEventListener('abort', reset, { once: true })

  function add(segment: Segment, wav: Blob) {
    const row = document.createElement('li')
    const description = document.createElement('span')
    const reason = segment.reason === 'stop' ? t.stopReason : t[segment.reason]
    description.textContent = [
      '#' + segment.id + ' · ' + seconds(segment.start) + ' – ' + seconds(segment.end),
      seconds(segment.end - segment.start),
      reason,
      t.decision + ' ' + (segment.delay * 1000) / outputRate + ' ms',
    ].join(' · ')
    const button = document.createElement('button')
    button.textContent = t.play
    button.disabled = busy
    button.onclick = () => {
      if (busy || signal.aborted) return
      const same = active?.button === button
      stop()
      if (same) return
      status.textContent = ''
      const audio = new Audio(URL.createObjectURL(wav))
      active = { audio, button }
      button.textContent = t.stopPlayback
      const failed = () => {
        if (active?.audio === audio) {
          stop()
          status.textContent = t.playbackError
        }
      }
      audio.onended = () => {
        if (active?.audio === audio) stop()
      }
      audio.onerror = failed
      void audio.play().catch(failed)
    }
    row.append(description, button)
    list.prepend(row)
    if (list.childElementCount > 6) list.lastElementChild?.remove()
    clear.disabled = false
  }
  return {
    reset,
    add,
    setBusy(value: boolean) {
      busy = value
      if (busy) stop()
      for (const button of list.querySelectorAll('button')) button.disabled = busy
    },
  }
}
