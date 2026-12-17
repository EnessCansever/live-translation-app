# Local speech synthesis

Run one Python 3.12 process on the development machine. It serves Kokoro
English and experimental Piper Turkish on IPv4 loopback. The web and Node
applications have no connection to this service yet.

## Setup

From the repository root, create a dedicated environment and install the
pinned dependencies. The versions were tested on Apple Silicon.

```sh
cd services/speech
python3.12 -m venv .venv
.venv/bin/python -m pip install --no-cache-dir -r requirements.txt
.venv/bin/python -m pip check
test -f .env || cp .env.example .env
```

Edit the ignored `.env` with paths to existing local files. The service
never downloads models. Keep the model files outside the repository.

- Kokoro needs the INT8 ONNX model and a voice bundle containing
  `am_fenrir` (default) and `am_michael`. English uses `en-us`.
- Piper needs the matching Turkish DFKI ONNX model and JSON configuration.
  **Experimental use only.** Commercial deployment is blocked pending
  [license review](../../docs/model-licenses.md).
- Set either provider's enable flag to `false` to skip it. Speed and length
  scale accept 0.5–2.0. A larger Piper length scale slows speech.
  Set `SPEECH_PORT` to change the default port and
  `SYNTHESIS_TIMEOUT_SECONDS` to change the 10-second deadline.

## Run

In `services/speech`, load only a trusted local shell configuration. Quote
values containing spaces. Restart the process after configuration changes.

```sh
( set -a; . ./.env && exec .venv/bin/python -m speech )
```

Use the module entry point to keep one worker, no reload, no access log and
a fixed bind address of `127.0.0.1`. Stop with Ctrl+C. Only trusted local
processes should have access. There is no authentication. Browser requests
with Origin or Sec-Fetch-Site are rejected. Do not expose the port to the LAN.

## Verify

Run these commands in another terminal. The examples discard audio after
reporting the HTTP headers. Use synthetic text only. Avoid private input in
shell history or command-line arguments.

```sh
curl -fsS http://127.0.0.1:8001/health
curl -fsS -D - -o /dev/null http://127.0.0.1:8001/synthesize \
  -H 'Content-Type: application/json' -d '{"language":"en","text":"Can you hear me clearly?"}'
curl -fsS -D - -o /dev/null http://127.0.0.1:8001/synthesize \
  -H 'Content-Type: application/json' -d '{"language":"tr","text":"Sesimi net duyabiliyor musun?"}'
```

Health returns HTTP 200 with a status and boolean flags under
`providers.kokoro` and `providers.piper`. Status is `ok` if at least one
provider loaded, otherwise `unavailable`. Check the flag for the desired
language. Health checks do not run inference.

Send uncompressed JSON up to 8 KiB. Text must contain 1–500 characters
and cannot consist solely of whitespace. Only English accepts an optional
`voice` field. Successful calls return in-memory mono PCM16 WAV at the
provider's sample rate. The server does not save audio or log requests.

Errors use a single `error` code. Invalid input returns 400, blocked clients
403, slow uploads 408, oversized bodies 413 and unsupported media 415.
Unavailable providers return 503 and inference failures 500. There is no
waiting queue. A busy worker returns 429. After a 504 timeout or cancellation,
native work can continue. Capacity remains occupied until it finishes.
Shutdown also waits for running inference. A stuck native call may require
manual process termination.

## Automated checks

From `services/speech`, run the in-process HTTP tests with fake providers.
No model files or running server are needed.

```sh
.venv/bin/python -m unittest discover -s tests -v
```
