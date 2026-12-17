# Speech translation architecture

V1 will focus on high-quality, real-time translated audio calls between two
people. The first integration milestone is a single user speaking Turkish or
English and receiving captions and speech in the other language. Development
and testing must run without paid services.

## What exists

| Component | Current behavior |
| --- | --- |
| `apps/web` | Vite serves a React verification screen from `index.html`. Tailwind, bundled fonts and CSS tokens provide system, light and dark themes. |
| `apps/api` | Express serves `GET /health` with `{"status":"ok"}`. Helmet, CORS, a 100 KB JSON limit, error handlers and Pino are configured. |
| `packages/shared` | Zod schemas and inferred types cover `en`, `tr` and the health response. The API imports the health type. |
| [`services/speech`](../services/speech/README.md) | Standalone Python 3.12 service with internal `GET /health` and `POST /synthesize`. The Node API does not call it yet. |
| Tooling | npm workspaces use strict TypeScript. API development, type checks and builds first compile shared. GitHub Actions runs npm quality checks and builds on pushes and pull requests to main and on manual dispatch. |

The Vite development entries `/translation-test.html` and `/tts-test.html`
exercise independent browser APIs. Their scripts and styles live in
`apps/web/src/dev`. Keep these pages out of product imports and production
build inputs. A development server can expose both pages to anyone who can
reach it.

[Phase 1 observations](phase-1-benchmarks.md) cover separate experiments
with prerecorded audio, browser APIs and external local model installations.
The repository has no microphone pipeline, integrated VAD, Node speech
endpoints or room transport.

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
  Keep multipart details, provider URLs and credentials on the server.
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

## Proposed API and configuration

| Endpoint | Contract |
| --- | --- |
| `GET /health` | Preserve existing process liveness regardless of model readiness. |
| `GET /api/speech/capabilities` | Report transcription and synthesis readiness by language, without internal addresses. Browser translation readiness stays in the browser. |
| `POST /api/speech/transcribe?language=tr` | Accept bounded binary WAV with a validated source language. Return original text and language. |
| `POST /api/speech/synthesize` | Accept bounded JSON containing text and target language. Return binary WAV at the model's native sample rate. |

Only the health endpoint exists in Node today. Use a route-specific binary parser for
audio. Keep the existing JSON limit and validate text length separately.
Check WAV headers, sample count, actual byte length, channels and duration
before forwarding. Python reports readiness separately for each provider.

The API currently validates `NODE_ENV`, `PORT`, `CLIENT_ORIGIN` and `LOG_LEVEL`
and loads an optional local environment file. Future server-only settings
include `HOST`, `WHISPER_BASE_URL`, `SPEECH_BASE_URL`, `WHISPER_TIMEOUT_MS`
and `SYNTHESIS_TIMEOUT_MS`. Configure model paths, voice IDs, speed and
length scale in the Python environment. Validate settings at startup.
Commit only safe examples. Never place private configuration in Vite variables.

## Audio and session lifecycle

1. Start with manual capture and release. Use AudioWorklet for PCM frames.
   Read the actual sample rate, mix to mono and apply filtered resampling
   with state preserved across blocks. Encode signed 16-bit little-endian
   PCM at 16 kHz in a WAV container for recognition.
2. Validate manual segments first. Later evaluate client-side Silero VAD
   with pre-roll, minimum speech duration and a maximum segment length.
   Use one segmentation authority. Reject silence and empty transcripts.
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
or Sec-Fetch-Site headers. Node currently omits a listen host. Bind Node to
loopback before adding speech routes. Check Host and Origin, reject unexpected media
types and rate-limit expensive work. CORS alone cannot restrict access.
Never accept provider destinations or file paths from clients.

Explain that raw audio crosses the local network to the GPU host. Restrict
access to the development machine and use protected transport such as an
SSH tunnel. Verify firewall rules and provider logs before using real speech.
Keep audio in memory, return sensitive responses with `Cache-Control: no-store`
and record only timings, counts and error codes. Never log text or audio.

Open questions include the VAD runtime and thresholds, browser coverage,
safe queue and timeout limits, sustained load and [licensing](model-licenses.md).
Measure warm and cold runs separately, including endpoint delay, both network
round trips, inference, translation, decoding and playback. Verify audible
onset separately from browser events. Production access controls, distribution
rights and full-duplex performance require separate review.
