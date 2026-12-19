# Speech translation architecture

V1 will focus on high-quality, real-time translated audio calls between two
people. The first integration milestone is a single user speaking Turkish or
English and receiving captions and speech in the other language. Development
and testing must run without paid services.

## What exists

| Component | Current behavior |
| --- | --- |
| `apps/web` | Vite serves a React verification screen from `index.html`. Tailwind, bundled fonts and CSS tokens provide system, light and dark themes. |
| `apps/api` | Express serves `GET /health` with `{"status":"ok"}`. It forwards validated WAV uploads to whisper.cpp. Helmet, CORS, a 100 KB JSON limit, error handlers and Pino are configured. |
| `packages/shared` | Zod schemas and inferred types cover `en`, `tr` and the health and transcription responses. |
| [`services/speech`](../services/speech/README.md) | Standalone Python 3.12 service with internal `GET /health` and `POST /synthesize`. The Node API does not call it yet. |
| Tooling | npm workspaces use strict TypeScript. Web and API development, tests, type checks and builds first compile shared. GitHub Actions runs npm quality checks and builds on pushes and pull requests to main and on manual dispatch. |

The Vite development entries `/translation-test.html` and `/tts-test.html`
exercise independent browser APIs. At `http://localhost:5173/microphone-test.html`,
manual recording uses AudioWorklet and sends one WAV to the local Node API
on stop or after 30 seconds. Cancel before submission to discard the recording.
Start `npm run dev:web` alongside the API. Run `npm test -w apps/web` for
synthetic audio and request tests. The evaluation scripts and styles live in
`apps/web/src/dev`. Keep these pages out of product imports and production
build inputs. A development server can expose both pages to anyone who can
reach it.

[Phase 1 observations](phase-1-benchmarks.md) cover separate experiments
with prerecorded audio, browser APIs and external local model installations.
The production app has no microphone UI, client-side VAD, Node TTS
integration or room transport.

## Planned releases and media boundaries

**V1 — audio calls.** Two guests can join by invitation link without mandatory
registration. Each can speak Turkish or English, read live translated captions,
hear neural speech in the other language and exchange translated text messages.
Provide microphone controls, audio device selection and connection recovery.
Use the audio waveform as the central visual element on responsive desktop
and mobile layouts. Offer English and Turkish interfaces independently of
the spoken languages.

**V2 — video calls.** Defer camera previews and controls until video support.
Screen sharing is also outside V1. Request only microphone access for V1
capture. Never open a camera or request camera permission in V1.

Keep these responsibilities separate as calls are implemented.

- **Rooms and signaling.** Socket.IO coordinates invitations, membership,
  signaling and recovery. Enforce the two-person limit by participant.
  Muting, replacing a device or adding a track must not change membership.
- **Media transport.** WebRTC carries peer-to-peer tracks. Start with audio.
  Future camera tracks can use the same connection without changing room
  rules or translation logic. Defer camera-specific code until V2.
- **Speech processing.** Capture produces audio segments. Transcription
  consumes segments and returns source text. Translation consumes text
  from speech or chat. Display translated captions as soon as text is ready.
  Synthesis produces audio and playback schedules it on the selected output.
  Keep peer connections and signaling events out of these processing steps.

Evaluate V1 by end-to-end latency, segmentation reliability, recognition and
translation accuracy, speech naturalness and connection stability. Check
for echo, feedback, stale playback and resource leaks during recovery.

## Planned single-user prototype

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Node API
    participant W as Whisper on GPU host
    participant P as Local Python TTS
    B->>N: Finalized WAV segment and source language
    N->>W: POST /inference with translate=false
    W-->>N: Original transcript
    N-->>B: Validated transcript
    B->>B: Translate locally and display captions
    B->>N: Translated text and target language
    N->>P: Synthesize with the selected local model
    P-->>N: WAV
    N-->>B: Validated audio
    B->>B: Decode and play
```

- **Browser.** Ask for microphone access on user action. Check the secure
  context and translation pair before capture. Provide a separate user action
  for [Translator initialization](https://developer.chrome.com/docs/ai/translator-api),
  show download progress and reuse the instance. If unavailable, offer the
  original transcript and explain why translation is unavailable.
- **Node.js.** Expose only the application API. Validate input and provider
  responses, route requests to configured services and normalize failures.
  Keep provider-specific multipart fields, provider URLs and credentials on the server.
- **Whisper.** Run a persistent whisper.cpp server on the GPU host, using CUDA
  when available. Request the specified source language and disable direct
  translation. Verify the deployed server's multipart fields and logging.
- **Python.** One Uvicorn worker loads enabled models at FastAPI startup.
  A dedicated thread runs one synthesis at a time. Concurrent requests
  receive HTTP 429, including while timed-out inference is still running.
  Both models ran together in a short local smoke test. Sustained memory
  pressure and swap behavior remain unverified.
- **Shared contracts.** Add provider-neutral language, request, response and
  error schemas as endpoints are implemented. Keep browser and server APIs
  out of shared code. Preserve the current design tokens and translation
  resources when moving behavior into the product.

English candidates are Kokoro INT8 with `am_fenrir` first and `am_michael`
as an alternative. Turkish Piper `tr_TR-dfki-medium` is experimental.
If synthesis fails, keep captions visible and offer local SpeechSynthesis
when a matching local voice exists. Never select a remote voice implicitly.
The prototype must work without a remote speech provider.

## Local transcription API

Start a persistent multilingual whisper.cpp server separately. Set
`WHISPER_BASE_URL` in the ignored `apps/api/.env` to its HTTP or HTTPS origin
without a path (default `http://127.0.0.1:8080`). See
[`.env.example`](../apps/api/.env.example) for defaults. Existing process
variables take precedence. Keep private settings out of Vite and Git.

From the repository root, run `npm ci` on a fresh checkout and `npm run dev:api`.
In another terminal, set `WAV` to a local test recording and run:

```sh
curl -fsS http://127.0.0.1:4000/health
curl -fsS -F "file=@${WAV};type=audio/wav" -F language=tr \
  http://127.0.0.1:4000/api/transcriptions |
  node -e 'const {text, language, durationMs} = JSON.parse(require("node:fs").readFileSync(0, "utf8")); console.log({language, durationMs, characters: text.length})'
```

`POST /api/transcriptions` takes exactly one multipart `file` and one
`language` (`tr` or `en`). Send RIFF/WAVE with mono 16 kHz signed PCM16,
including optional padded metadata chunks. The API checks the actual bytes.
It sends the WAV, including metadata, to `POST /inference` with the source
language, `translate=false` and `response_format=json`. No retries or redirects.

HTTP 200 returns `text` (trimmed, possibly empty), the requested `language`
and `durationMs`. This measures the provider call from multipart preparation
through network transfer, inference and response validation. It excludes the
client upload, WAV checks and delivery to the client. Health checks report
process liveness independently of Whisper.

- One active upload or inference per API process, no queue. Busy requests
  receive 429. Disconnects and timeouts abort the HTTP call. The GPU may
  continue working after the Node slot is released.
- `MAX_AUDIO_BYTES` defaults to 2097152 (2 MiB, about 65 seconds of PCM).
  Allow 16 KiB extra for the multipart envelope. Uploads time out after
  15 seconds (408). Invalid inputs return 400, oversize 413 and wrong
  media types 415.
- `WHISPER_TIMEOUT_MS` defaults to 15000 (504). Unreachable providers,
  non-success responses, invalid JSON or schema and responses above
  256 KiB return 502 without exposing provider details.
- Run `npm test -w apps/api` against a loopback mock without models or a GPU.

Provider readiness and synthesis endpoints remain planned. Keep future
`SPEECH_BASE_URL` and `SYNTHESIS_TIMEOUT_MS` server-side. Configure model
paths, voice IDs, speed and length scale in the Python environment.

## Local VAD diagnostics

Use desktop Chrome on localhost. Run `npm ci` on a fresh checkout. Manual
transcription works without the model. For diagnostics only, run this once
from the repository root. It checks the [pinned export](model-licenses.md#browser-vad-artifact)
before writing to the ignored model directory and refuses to overwrite files.

```sh
node --input-type=module <<'NODE'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
const url = 'https://raw.githubusercontent.com/snakers4/silero-vad/be95df9152c0d7618fa1edfeb296fc3dae32376f/src/silero_vad/data/silero_vad_16k_op15.onnx'
const response = await fetch(url, { redirect: 'error' })
if (!response.ok) throw new Error('Model download failed')
const bytes = new Uint8Array(await response.arrayBuffer())
const expected = '7ed98ddbad84ccac4cd0aeb3099049280713df825c610a8ed34543318f1b2c49'
if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('Checksum mismatch')
mkdirSync('models/local', { recursive: true })
writeFileSync('models/local/silero_vad_16k_op15.onnx', bytes, { flag: 'wx' })
NODE
```

Run `npm test -w apps/web` for deterministic tests and a local WASM smoke
test that skips when the model is absent. Start `npm run dev:web`, open
`http://localhost:5173/microphone-test.html`, select **Local VAD diagnostics
only** and click **Start diagnostics**. Speak, pause and stop or cancel.
Check that no transcription request or external asset request appears in
DevTools. The Node API is unnecessary in this mode.

Vite serves the model and matching MJS and WASM files directly from local
storage. Diagnostics and automatic segmentation use the same single-threaded WASM worker.
It replaces the WAV worker and consumes the same microphone blocks.
Following the [reference implementation](https://github.com/snakers4/silero-vad/blob/v6.2/src/silero_vad/utils_vad.py),
each call uses 64 previous samples and 512 new samples in Float32
`input[1,576]`, scalar Int64 `sr=16000` and Float32 `state[2,1,128]`.
The worker validates `output[1,1]` and carries `stateN[2,1,128]` forward.
Each run starts with zeros. Inference excludes the padded final frame.
Diagnostics alone apply no thresholds and retain no audio for replay.

The 30-second diagnostic run allows one inference and eight waiting frames.
Overload stops the run visibly. Stop drains pending frames and releases the
session. Cancel terminates the worker immediately. Initialization includes
worker startup, asset loading and session creation. Frame timing covers
prediction and validation. Peak queue depth excludes the active call.
Metrics refresh at most eight times per second plus a final update.
These measurements are experimental.

## Automatic segmentation evaluation

On the same development page, select **Automatic segmentation** and click
**Start listening**. The microphone stays open for up to 120 seconds. Try
short words, typing, quiet speech, pauses and continuous speech longer than
15 seconds. Check the waveform, state, probability, rejected candidates and
completed segments. Confirm in DevTools that no audio leaves the browser.
Manual transcription and diagnostics retain their 30-second limits.

The worker applies the configurable defaults in
[`segmenter.ts`](../apps/web/src/audio/segmenter.ts) after each Silero call.
Timing uses 16 kHz sample positions, with 512 samples per frame (32 ms).
Durations round up to whole frames except the hard limit, which rounds down.

- Listening enters a candidate at probability ≥ 0.55. Four consecutive
  frames (128 ms), starting with that frame and staying ≥ 0.35, confirm
  speech. Shorter candidates are rejected. Include up to ten preceding
  frames (320 ms) without crossing the previous exclusive end.
- Below 0.35, speaking enters ending. A return to ≥ 0.55 before 20 quiet
  frames (640 ms) keeps the pause in the same segment. Otherwise keep
  up to five trailing frames (160 ms) from the silence already observed.
- The 15-second limit includes padding and allows 468 frames (14.976 s).
  Continuous speech carries on at the next sample without reconfirmation.
  If a pause crosses the limit, resolve it before splitting or trimming.
  The limit takes priority over trailing silence. A split may bisect a word.
- **Stop listening** drains queued frames and finalizes confirmed speech.
  A partial final frame can supply real audio but cannot confirm speech.
  Cancel, disconnection or overload discards unfinished speech. Each new
  session creates fresh model state, a new session ID and increasing segment
  IDs within the session. The worker bounds PCM history to the length limit,
  ending silence and one extra frame. The eight-frame queue limit still applies.

Times are relative to captured audio. Decision delay measures samples from
the last frame treated as speech to finalization, excluding compute and UI
latency. These thresholds are experimental. Whispers can fall below the
start threshold and non-speech sounds can still trigger a segment.

The page keeps only the latest six PCM16 WAV clips in memory. Play them
individually after capture ends. Clear history to discard clips without
resetting session totals. Starting a new session, changing modes or leaving
the page also clears history. There is no automatic transcription.

## Audio and session lifecycle

1. The evaluation page uses one microphone stream. The AudioWorklet mixes
   to mono and transfers blocks of up to 1024 samples to a dedicated worker.
   The worker returns buffers for reuse. If all 16 are outstanding when
   another is needed, capture fails and the recording is discarded.
   A windowed sinc filter retains history and phase between blocks. The
   worker assembles 512-sample Float32 frames at 16 kHz (32 ms) and keeps
   up to 30 seconds for manual recording. Stop flushes the filter and
   zero-pads a partial frame. Only valid samples enter the PCM16 WAV.
   Cancellation discards the worker and its state. There is no live monitoring.
2. Before integrating automatic segments with transcription, compare browser
   and server VAD behavior for clipping and duplicate filtering. Use one
   segmentation authority. Reject silence and empty transcripts.
3. Keep one active turn and at most one waiting segment. Finalize each
   segment once. Signal a full queue instead of accumulating stale audio.
   Give each turn a session ID and sequence number. Check both after every
   asynchronous step before updating captions or scheduling playback.
4. Apply finite deadlines per provider. On stop, timeout or disconnect,
   abort requests, clear queued work and stop playback. Native inference may
   continue after cancellation. Discard late results and retain capacity
   limits until the worker actually finishes.
5. Start half-duplex. Suspend capture while processing and playing speech,
   then clear buffered audio before listening again. Test with headphones
   and echo cancellation. On disposal release tracks, worklets, audio
   contexts, translators, listeners and timers.

Both translation directions must work in the half-duplex prototype, one turn
at a time. Keep this turn-taking policy in session coordination so future
full-duplex calls can run capture and playback independently with echo
control, interruption and per-speaker ordering.

## Privacy and release boundaries

Python binds to loopback and rejects browser-originated requests with Origin
or Sec-Fetch-Site headers. Node binds to `HOST=127.0.0.1` and `PORT=4000` by default.
Transcription checks Host and rejects an Origin other than `CLIENT_ORIGIN`
with 403. Local clients without Origin can still call it. There is no
authentication or per-client rate limit. Keep it on loopback.
Never accept provider destinations or file paths from clients.

The current LAN HTTP link carries audio and transcripts unencrypted.
Use it only for trusted development with consent. Restrict
access to the development machine and use protected transport such as an
SSH tunnel. Verify firewall rules and provider logs before using real speech.
Keep audio in memory, return sensitive responses with `Cache-Control: no-store`
and record only timings, counts and error codes. Never log text or audio.

Open questions include VAD thresholds, browser coverage,
safe queue and timeout limits, sustained load and [licensing](model-licenses.md).
Measure warm and cold runs separately, including endpoint delay, both network
round trips, inference, translation, decoding and playback. Verify audible
onset separately from browser events. Production access controls, distribution
rights and full-duplex performance require separate review.
