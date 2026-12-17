# Phase 1 speech experiments

These are user-reported observations from separate local experiments.
They have not been independently reproduced. The runs used different inputs
and timing boundaries. Do not add their durations to predict end-to-end
latency or use them as production performance guarantees.

## Hardware

| Host | Profile | Workload |
| --- | --- | --- |
| A | MacBook Air M1, 8 GB RAM, macOS ARM64 | Development, browser translation and local neural synthesis |
| B | Windows 11, 16 GB RAM, NVIDIA RTX 3050 Ti Laptop GPU, 4 GB VRAM | CUDA-enabled whisper.cpp |

The hosts communicated over a local network. The browser version, network
conditions and background load were not reported.

## Recognition and segmentation

- **Cold transcription.** Multilingual Whisper Medium on CUDA took about
  3.29 seconds for a 20.3-second Turkish recording, including initialization.
  The whisper.cpp revision and repeat count were not supplied.
- **Persistent server.** Three local HTTP requests translating a 45-second
  recording with roughly 10 seconds of speech averaged about 964 ms.
  This was a translation experiment. The prototype will request original
  text using multipart `POST /inference`, the source language and
  `translate=false`. Direct Whisper translation produced semantic errors
  on longer recordings.
- **Voice activity detection.** Silero VAD v6.2.0 with 650 ms minimum silence
  detected the three intended speech regions in a prerecorded sample.
  Processed audio samples fell by about 77%. This measures sample reduction,
  not processing speed. Basic whisper-stream VAD previously produced
  hallucinations during silence. Live Silero behavior remains unverified.

## Chrome Translator API

| Direction or input | Sample | Reported time |
| --- | --- | --- |
| Turkish to English | 4 short examples | About 49.7 ms mean |
| English to Turkish | 5 short examples | About 52.3 ms mean |
| Corrected Turkish transcript | 473 characters | 122.4 ms |

The evaluation page times translation separately from model initialization
and download. Some semantic and grammatical errors remained. No formal
accuracy score or repeated-run distribution was supplied.

## Local neural speech synthesis

Each language used five short sentences and three measured runs per
sentence after warm-up, for 15 runs per language. The five supplied timing
values for each language are listed in the order reported. Individual run
logs and the exact per-sentence aggregation method were not supplied.

| Candidate | Five reported values (ms) | Overall mean (ms) | Median (ms) |
| --- | --- | ---: | ---: |
| English, Kokoro Fenrir | 129.64, 167.46, 219.13, 354.78, 467.59 | 267.72 | 219.97 |
| Turkish, Piper DFKI | 28.31, 51.79, 57.45, 67.16, 107.52 | 62.45 | 56.33 |

- **English.** Kokoro ONNX 0.6.1, Python 3.12, INT8 model, `am_fenrir`,
  speed 1.0. Phoneme-based pronunciation overrides were tested.
  `am_michael` is an alternative voice without separate reported timings.
- **Turkish.** Piper TTS 1.9.2, `tr_TR-dfki-medium`, `length_scale` 0.95.
  Model initialization was reported separately at 261.58 ms. This voice
  has [unresolved licensing constraints](model-licenses.md).

The overall medians are reported statistics. They cannot be reconstructed
from the five values alone. Synthesis timing does not measure when a
listener first heard the audio. The environments and models were external
to this repository. Joint operation on 8 GB RAM remains unverified.

## Browser speech fallback

Local Yelda (Turkish) and Aaron (English) were evaluated as fallbacks.
Startup appeared fast by browser events, but the voices sounded robotic to
the evaluator. No numeric latency or acoustic measurement was supplied.
The browser test measures the interval from Speak to the start event,
speech excluding pauses and total elapsed time. Remote voices require
explicit selection and confirmation.

Future comparisons should record model revisions, warm-up policy, sample
lengths, per-stage timings and failures without retaining conversation data.
