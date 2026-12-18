const pcmGuid = Buffer.from('0100000000001000800000aa00389b71', 'hex')

function supportedFormat(fmt: Buffer): boolean {
  if (fmt.length < 16) return false
  const encoding = fmt.readUInt16LE(0)
  if (encoding === 1) {
    if (fmt.length !== 16 && (fmt.length !== 18 || fmt.readUInt16LE(16) !== 0)) return false
  } else if (
    encoding !== 0xfffe ||
    fmt.length !== 40 ||
    fmt.readUInt16LE(16) !== 22 ||
    fmt.readUInt16LE(18) !== 16 ||
    !fmt.subarray(24).equals(pcmGuid)
  ) {
    return false
  }

  return (
    fmt.readUInt16LE(2) === 1 &&
    fmt.readUInt32LE(4) === 16_000 &&
    fmt.readUInt32LE(8) === 32_000 &&
    fmt.readUInt16LE(12) === 2 &&
    fmt.readUInt16LE(14) === 16
  )
}

export function isSupportedWav(audio: Buffer): boolean {
  if (
    audio.length < 46 ||
    audio.toString('latin1', 0, 4) !== 'RIFF' ||
    audio.readUInt32LE(4) !== audio.length - 8 ||
    audio.toString('latin1', 8, 12) !== 'WAVE'
  )
    return false

  let format = false
  let samples = false
  let offset = 12
  while (offset < audio.length) {
    if (audio.length - offset < 8) return false
    const id = audio.toString('latin1', offset, offset + 4)
    const size = audio.readUInt32LE(offset + 4)
    const start = offset + 8
    const end = start + size
    if (end > audio.length) return false
    if (id === 'fmt ') {
      if (format || !supportedFormat(audio.subarray(start, end))) return false
      format = true
    } else if (id === 'data') {
      if (!format || samples || size === 0 || size % 2 !== 0) return false
      samples = true
    }
    // RIFF pads odd-sized chunks to a word boundary outside the declared size.
    offset = end + (size % 2)
  }
  return samples && offset === audio.length
}
