export function waveform(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const history = new Float32Array(240)
  let frame = 0
  let last = 0
  let active = false

  function draw() {
    frame = 0
    const { clientWidth: width, clientHeight: height } = canvas
    const scale = window.devicePixelRatio
    if (
      canvas.width !== Math.round(width * scale) ||
      canvas.height !== Math.round(height * scale)
    ) {
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.strokeStyle = getComputedStyle(canvas).color
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    const count = Math.min(history.length, Math.floor(width / 5))
    for (let i = 0; i < count; i++) {
      const peak = history[history.length - count + i]!
      const half = Math.max(0.5, Math.min(1, Math.sqrt(peak) * 1.35) * height * 0.45)
      const x = width / 2 + (i - (count - 1) / 2) * 5
      ctx.globalAlpha = active ? 0.45 + Math.min(0.55, peak * 4) : 0.32
      ctx.beginPath()
      ctx.moveTo(x, height / 2 - half)
      ctx.lineTo(x, height / 2 + half)
      ctx.stroke()
    }
  }

  const observer = new ResizeObserver(draw)
  observer.observe(canvas)
  dark.addEventListener('change', draw)
  window.addEventListener('resize', draw)
  function reset() {
    cancelAnimationFrame(frame)
    history.fill(0)
    active = false
    draw()
  }
  return {
    push(peak: number) {
      const now = performance.now()
      if (reduced.matches && now - last < 250) return
      last = now
      active = true
      history.copyWithin(0, 1)
      history[history.length - 1] = Math.max(peak, history[history.length - 2]! * 0.8)
      if (!frame) frame = requestAnimationFrame(draw)
    },
    reset,
    dispose() {
      reset()
      observer.disconnect()
      dark.removeEventListener('change', draw)
      window.removeEventListener('resize', draw)
    },
  }
}
