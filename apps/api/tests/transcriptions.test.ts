import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { after, before, beforeEach, test } from 'node:test'
import { transcriptionResponseSchema } from '@live-translation/shared'

let reply: (res: ServerResponse) => void
let forwarded: FormData
let calls = 0
const upstream = createServer(async (req, res) => {
  calls++
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/inference')
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  forwarded = await new Response(Buffer.concat(chunks), {
    headers: { 'content-type': req.headers['content-type']! },
  }).formData()
  reply(res)
})

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}

const api = createServer()
let base: string
before(async () => {
  process.env.WHISPER_BASE_URL = await listen(upstream)
  process.env.WHISPER_TIMEOUT_MS = '500'
  process.env.MAX_AUDIO_BYTES = '1024'
  process.env.CLIENT_ORIGIN = 'http://localhost:5173'
  const { app } = await import('../src/app.js')
  api.on('request', app)
  base = await listen(api)
})
beforeEach(() => {
  calls = 0
  reply = res => res.end(JSON.stringify({ text: ' Test ' }))
})
after(() => {
  for (const server of [api, upstream]) {
    server.close()
    server.closeAllConnections()
  }
})

function wav(metadata = false) {
  const extra = metadata
    ? Buffer.from('JUNK\x03\0\0\0abc\0LIST\x04\0\0\0INFO', 'latin1')
    : Buffer.alloc(0)
  const audio = Buffer.alloc(48 + extra.length)
  audio.write('RIFF')
  audio.writeUInt32LE(audio.length - 8, 4)
  audio.write('WAVEfmt ', 8)
  audio.writeUInt32LE(16, 16)
  audio.writeUInt16LE(1, 20)
  audio.writeUInt16LE(1, 22)
  audio.writeUInt32LE(16000, 24)
  audio.writeUInt32LE(32000, 28)
  audio.writeUInt16LE(2, 32)
  audio.writeUInt16LE(16, 34)
  extra.copy(audio, 36)
  audio.write('data', 36 + extra.length)
  audio.writeUInt32LE(4, 40 + extra.length)
  return audio
}

function upload(language = 'tr', audio = wav()) {
  const form = new FormData()
  form.append('file', new Blob([audio], { type: 'audio/wav' }), 'private.wav')
  form.append('language', language)
  return form
}

function post(body = upload(), signal?: AbortSignal) {
  return fetch(base + '/api/transcriptions', { method: 'POST', body, signal })
}

for (const language of ['tr', 'en']) {
  test('forwards original WAV and disables translation for ' + language, async () => {
    const audio = wav(language === 'tr')
    const res = await post(upload(language, audio))
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    const result = transcriptionResponseSchema.parse(await res.json())
    assert.equal(result.text, 'Test')
    assert.equal(result.language, language)
    assert.equal(forwarded.get('translate'), 'false')
    assert.equal(forwarded.get('response_format'), 'json')
    assert.equal(forwarded.get('language'), language)
    const file = forwarded.get('file')
    assert.ok(file instanceof File)
    assert.equal(file.name, 'audio.wav')
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), audio)
  })
}

for (const [name, offset, value] of [
  ['signature', 0, 0],
  ['encoding', 20, 3],
  ['channels', 22, 2],
  ['sample rate', 24, 8000],
  ['bit depth', 34, 8],
  ['data length', 40, 500],
] as const) {
  test('rejects incorrect ' + name, async () => {
    const audio = wav()
    audio.writeUInt16LE(value, offset)
    assert.equal((await post(upload('en', audio))).status, 400)
    assert.equal(calls, 0)
  })
}

test('rejects truncated WAV and invalid multipart fields before inference', async () => {
  const missing = upload()
  missing.delete('file')
  const duplicate = upload()
  duplicate.append('file', new Blob([wav()]), 'other.wav')
  const extra = upload()
  extra.append('translate', 'true')
  const repeated = upload()
  repeated.append('language', 'en')
  for (const form of [
    missing,
    duplicate,
    extra,
    repeated,
    upload('fr'),
    upload('enX'),
    upload('tr', wav().subarray(0, 46)),
  ]) {
    assert.equal((await post(form)).status, 400)
  }
  assert.equal(calls, 0)
})

test('limits file and multipart body sizes', async () => {
  for (const size of [1025, 20000]) {
    assert.equal((await post(upload('tr', Buffer.alloc(size)))).status, 413)
  }
  assert.equal(calls, 0)
})

test('rejects malformed multipart without echoing input and recovers', async () => {
  for (const type of ['multipart/form-data', 'multipart/form-data; boundary=broken']) {
    const res = await fetch(base + '/api/transcriptions', {
      method: 'POST',
      headers: { 'content-type': type },
      body: '--broken\r\nContent-Disposition: form-data; name="language"\r\n\r\nprivate',
    })
    assert.equal(res.status, 400)
    assert.doesNotMatch(await res.text(), /private|broken|stack/i)
  }
  assert.equal(calls, 0)
  assert.equal((await post()).status, 200)
})

test('accepts the exact audio size limit with language first', async () => {
  const audio = Buffer.alloc(1024)
  wav().copy(audio)
  audio.writeUInt32LE(1016, 4)
  audio.writeUInt32LE(980, 40)
  const form = new FormData()
  form.set('language', 'en')
  form.set('file', new Blob([audio]), 'segment.wav')
  assert.equal((await post(form)).status, 200)
})

test('rejects unapproved browser origins', async () => {
  const res = await fetch(base + '/api/transcriptions', {
    method: 'POST',
    body: upload(),
    headers: { origin: 'https://example.org' },
  })
  assert.equal(res.status, 403)
  assert.equal(calls, 0)
})

test('returns an empty transcript for silence', async () => {
  reply = res => res.end(JSON.stringify({ text: '   ' }))
  const res = await post()
  assert.equal(transcriptionResponseSchema.parse(await res.json()).text, '')
})

for (const [status, body] of [
  [503, 'private'],
  [200, 'invalid JSON'],
  [200, '{"text":42,"secret":"private"}'],
  [200, 'x'.repeat(262145)],
] as const) {
  test('sanitizes upstream failure ' + status + ' of length ' + body.length, async () => {
    reply = res => res.writeHead(status).end(body)
    const res = await post()
    assert.equal(res.status, 502)
    assert.deepEqual(await res.json(), { error: 'Transcription failed' })
    assert.equal(calls, 1)
  })
}

test('times out once and releases capacity', async () => {
  reply = res => res.writeHead(200).write('{"text":')
  assert.equal((await post()).status, 504)
  assert.equal(calls, 1)
  reply = res => res.end('{"text":"ok"}')
  assert.equal((await post()).status, 200)
})

test(
  'rejects overlap, keeps health live and aborts inference on disconnect',
  { timeout: 5000 },
  async () => {
    const started = new Promise<ServerResponse>(resolve => {
      reply = resolve
    })
    const controller = new AbortController()
    const pending = post(upload(), controller.signal)
    const upstreamResponse = await started
    const closed = once(upstreamResponse, 'close')
    assert.equal((await post()).status, 429)
    assert.equal(calls, 1)
    assert.deepEqual(await (await fetch(base + '/health')).json(), { status: 'ok' })
    controller.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    await closed
    reply = res => res.end('{"text":"ok"}')
    assert.equal((await post()).status, 200)
  },
)
