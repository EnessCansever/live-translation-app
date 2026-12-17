import logging
from collections.abc import Callable
from contextlib import ExitStack

import numpy as np

from .audio import encode_wav
from .config import model_file, number

type Synthesize = Callable[[str, str | None], bytes]
type Loader = Callable[[ExitStack], Synthesize]


def load_kokoro(resources: ExitStack) -> Synthesize:
    import onnxruntime
    from kokoro_onnx import Kokoro

    onnxruntime.disable_telemetry_events()
    # The library's debug logger can include phonemes.
    logging.getLogger("kokoro_onnx").disabled = True
    logging.getLogger("phonemizer").disabled = True
    speed = number("KOKORO_SPEED", 1.0, 0.5, 2.0)
    engine = Kokoro(str(model_file("KOKORO_MODEL_PATH")), str(model_file("KOKORO_VOICES_PATH")))
    resources.callback(engine.voices.close)
    if not {"am_fenrir", "am_michael"}.issubset(engine.get_voices()):
        raise ValueError("Missing English voice")

    def synthesize(text: str, voice: str | None) -> bytes:
        samples, rate = engine.create(text, voice=voice or "am_fenrir", speed=speed, lang="en-us")
        return encode_wav(samples, rate)

    return synthesize


def load_piper(_resources: ExitStack) -> Synthesize:
    import onnxruntime
    from piper_tts import PiperVoice, SynthesisConfig

    onnxruntime.disable_telemetry_events()
    logging.getLogger("piper_tts.phoneme_ids").disabled = True
    settings = SynthesisConfig(length_scale=number("PIPER_LENGTH_SCALE", 0.95, 0.5, 2.0))
    engine = PiperVoice.load(model_file("PIPER_MODEL_PATH"), model_file("PIPER_CONFIG_PATH"))
    if engine.config.espeak_voice != "tr" or engine.config.phoneme_type != "espeak":
        raise ValueError("Expected Turkish eSpeak configuration")

    def synthesize(text: str, _voice: str | None) -> bytes:
        chunks = [chunk.audio_float_array for chunk in engine.synthesize(text, settings)]
        return encode_wav(np.concatenate(chunks), engine.config.sample_rate)

    return synthesize
