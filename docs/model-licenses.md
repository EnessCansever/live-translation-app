# Speech model licensing

This register tracks prototype candidates. It does not grant release
approval. Software, model weights, voice files and training data can carry
different terms. The local binaries and their checksums have not been audited.

## Turkish synthesis — Piper DFKI

**Experimental local candidate only. Commercial deployment is blocked
until the licensing questions are resolved.**

- **Software.** [Piper TTS 1.9.2](https://pypi.org/project/piper-tts/1.9.2/)
  lists GPL-3.0-or-later. Review obligations for the actual packaging and
  distribution method.
- **Weights.** The [DFKI medium model card](https://huggingface.co/rhasspy/piper-voices/blob/main/tr/tr_TR/dfki/medium/MODEL_CARD)
  references the dataset license. The terms for the specific local
  `tr_TR-dfki-medium` ONNX artifact and its redistribution remain unresolved.
  A repository-level license label does not establish clearance for every asset.
- **Data.** The [DFKI Turkish speech database](https://github.com/marytts/dfki-ot-data)
  identifies [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
  This restricts commercial use of the licensed material and includes
  attribution and share-alike conditions when applicable.
- **Decision.** Resolve the scope of those terms for the weights, output and
  intended use, obtain appropriate permission or choose another voice.
  Local experiments do not establish rights to deploy or distribute the model.

## English synthesis — Kokoro

- **Software.** The [Kokoro ONNX repository](https://github.com/thewh1teagle/kokoro-onnx/blob/main/LICENSE)
  publishes an MIT license. The reported runtime is [0.6.1](https://pypi.org/project/kokoro-onnx/0.6.1/).
- **Weights and voices.** The [upstream Kokoro-82M card](https://huggingface.co/hexgrad/Kokoro-82M)
  lists Apache-2.0 for its weights. Verify the source and terms of the exact
  INT8 conversion and voice bundle for `am_fenrir` and `am_michael`.
- **Data and deployment.** Training data and voice provenance for the tested
  artifacts remain unresolved. Review the phonemizer, runtime dependencies
  and required notices before any commercial release.

## Recognition and segmentation

| Candidate | Software and weights | Data and release status |
| --- | --- | --- |
| Multilingual Whisper Medium | [whisper.cpp](https://github.com/ggml-org/whisper.cpp/blob/master/LICENSE) uses MIT. [OpenAI Whisper](https://github.com/openai/whisper#license) identifies MIT for the original code and weights. | Verify the converted artifact, notices and CUDA redistribution terms if bundled. Training data rights were not independently reviewed. Release review pending. |
| Silero VAD v6.2 | The official 16 kHz ONNX export is in the [MIT-licensed Silero release](https://github.com/snakers4/silero-vad/blob/v6.2/LICENSE). [ONNX Runtime Web](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) uses MIT. | Browser diagnostics only. Training data terms and release eligibility remain under review. |

### Browser VAD artifact

- [Silero v6.2](https://github.com/snakers4/silero-vad/tree/v6.2), commit `be95df9152c0d7618fa1edfeb296fc3dae32376f`.
  The [official model](https://raw.githubusercontent.com/snakers4/silero-vad/be95df9152c0d7618fa1edfeb296fc3dae32376f/src/silero_vad/data/silero_vad_16k_op15.onnx) is `silero_vad_16k_op15.onnx` (1,289,603 bytes).
- SHA-256 `7ed98ddbad84ccac4cd0aeb3099049280713df825c610a8ed34543318f1b2c49`.
  The diagnostic worker checks this before creating a session.
- The browser uses [onnxruntime-web 1.31.1](https://www.npmjs.com/package/onnxruntime-web/v/1.31.1).
  Retain copyright and permission notices when redistributing MIT-covered
  components. Review third-party notices separately. The server-side
  whisper.cpp VAD artifact has not been matched to this export.

## Browser-managed providers

Chrome Translator and local SpeechSynthesis voices are accessed through
browser APIs. The project does not redistribute their engines or voice
assets. Browser, platform and voice terms, underlying weights and training
data have not been independently verified. Do not infer commercial rights
from API availability. Never switch to remote processing without consent.

## Before distribution

Record the upstream source, immutable revision, artifact digest, license
text, required notices and permitted use for each shipped component.
Review redistribution and hosted use separately. Keep model binaries,
voice bundles, local configuration and virtual environments out of Git.
