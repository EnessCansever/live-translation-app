import asyncio
import io
import json
import os
import threading
import unittest
import wave
from contextlib import ExitStack
from unittest.mock import patch

import numpy as np
from starlette.types import Message

from speech.app import create_app
from speech.audio import encode_wav
from speech.providers import Loader, Synthesize


class ServiceTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.entered = threading.Event()
        self.release = threading.Event()
        self.release.set()
        self.calls: list[tuple[str, str | None]] = []
        self.loads = 0

        def loader(rate: int) -> Loader:
            def load(_resources: ExitStack) -> Synthesize:
                self.loads += 1

                def speak(text: str, voice: str | None) -> bytes:
                    self.calls.append((text, voice))
                    self.entered.set()
                    if not self.release.wait(3):
                        raise TimeoutError()
                    if text == "private failure":
                        raise RuntimeError(text)
                    return encode_wav(np.array([-1, 0, 1], dtype=np.float32), rate)

                return speak

            return load

        settings = {
            "KOKORO_ENABLED": "true",
            "PIPER_ENABLED": "true",
            "SYNTHESIS_TIMEOUT_SECONDS": "2",
        }
        self.enterContext(patch.dict(os.environ, settings))
        self.app = create_app({"en": loader(24000), "tr": loader(22050)})
        await self.enterAsyncContext(self.app.router.lifespan_context(self.app))
        self.addCleanup(self.release.set)

    async def request(
        self, data: dict[str, object] | bytes | None = None, *, browser: bool = False
    ) -> tuple[int, bytes]:
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        headers = [(b"host", b"127.0.0.1:8001"), (b"content-type", b"application/json")]
        if browser:
            headers.append((b"origin", b"http://localhost:5173"))
        scope = {
            "type": "http",
            "method": "GET" if data is None else "POST",
            "path": "/health" if data is None else "/synthesize",
            "query_string": b"",
            "headers": headers,
            "http_version": "1.1",
        }
        incoming: asyncio.Queue[Message] = asyncio.Queue()
        incoming.put_nowait({"type": "http.request", "body": body[:4096], "more_body": True})
        incoming.put_nowait({"type": "http.request", "body": body[4096:]})
        messages: list[Message] = []

        async def send(message: Message) -> None:
            messages.append(message)

        await self.app(scope, incoming.get, send)
        start = messages[0]
        if data is not None and start["status"] == 200:
            self.assertIn((b"content-type", b"audio/wav"), start["headers"])
            self.assertIn((b"cache-control", b"no-store"), start["headers"])
        return start["status"], b"".join(m["body"] for m in messages[1:])

    async def test_health(self) -> None:
        status, body = await self.request()
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {
            "status": "ok", "providers": {"kokoro": True, "piper": True},
        })

    async def test_both_languages_and_voices(self) -> None:
        for lang, voice in [("en", None), ("tr", None), ("en", "am_michael"), ("en", "am_fenrir")]:
            data = {"text": "Test", "language": lang}
            if voice:
                data["voice"] = voice
            status, audio = await self.request(data)
            self.assertEqual(status, 200)
            self.assertEqual(self.calls[-1], ("Test", voice))
            with wave.open(io.BytesIO(audio)) as wav:
                self.assertEqual(wav.getframerate(), 24000 if lang == "en" else 22050)
                self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getnframes()), (1, 2, 3))
        self.assertEqual(self.loads, 2)

    async def test_sanitized_validation(self) -> None:
        for bad in [
            {"text": ""}, {"text": "  \t"}, {"text": "x" * 501}, {"text": 12},
            {"language": "de"}, {"voice": "private"}, {"voice": None},
            {"language": "tr", "voice": "am_fenrir"}, {"model_path": "private"},
        ]:
            with self.subTest(fields=list(bad)):
                status, body = await self.request({"language": "en", "text": "private", **bad})
                self.assertEqual(status, 400)
                self.assertEqual(json.loads(body), {"error": "invalid_request"})
        self.assertEqual((await self.request(b'{"private":'))[0], 400)
        self.assertEqual((await self.request(b"x" * 8193))[0], 413)
        blocked = await self.request({"language": "en", "text": "test"}, browser=True)
        self.assertEqual(blocked[0], 403)
        self.assertFalse(self.calls)
        self.assertEqual((await self.request({"language": "tr", "text": "ş" * 500}))[0], 200)

    async def test_disabled_providers_do_not_load(self) -> None:
        os.environ.update(KOKORO_ENABLED="false", PIPER_ENABLED="false")
        self.app = create_app()
        async with self.app.router.lifespan_context(self.app):
            _, body = await self.request()
            self.assertEqual(json.loads(body), {
                "status": "unavailable", "providers": {"kokoro": False, "piper": False},
            })
            self.assertEqual((await self.request({"text": "test", "language": "en"}))[0], 503)

    async def test_provider_failure_is_isolated(self) -> None:
        def broken(_resources: ExitStack) -> Synthesize:
            raise RuntimeError("private")

        old = self.app
        self.app = create_app({"en": broken, "tr": lambda _: old.state.providers["tr"]})
        with self.assertLogs("uvicorn.error", "ERROR") as logs:
            async with self.app.router.lifespan_context(self.app):
                _, body = await self.request()
                self.assertEqual(json.loads(body)["providers"], {"kokoro": False, "piper": True})
                self.assertEqual((await self.request({"text": "test", "language": "en"}))[0], 503)
                self.assertEqual((await self.request({"text": "test", "language": "tr"}))[0], 200)
        self.assertNotIn("private", str(logs.output))

    async def test_inference_error_is_private(self) -> None:
        status, body = await self.request({"language": "en", "text": "private failure"})
        self.assertEqual(status, 500)
        self.assertEqual(json.loads(body), {"error": "synthesis_failed"})

    async def test_busy_and_cancellation(self) -> None:
        self.release.clear()
        data = {"text": "test", "language": "en"}
        first = asyncio.create_task(self.request(data))
        self.assertTrue(await asyncio.to_thread(self.entered.wait, 1))
        self.assertEqual((await asyncio.wait_for(self.request(), 0.5))[0], 200)
        self.assertEqual((await self.request(data))[0], 429)
        first.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await first
        self.assertEqual((await self.request(data))[0], 429)
        self.assertEqual(len(self.calls), 1)

    async def test_timeout_retains_slot_until_completion(self) -> None:
        self.release.clear()
        self.app.state.timeout = 0.05
        data = {"text": "test", "language": "tr"}
        self.assertEqual((await self.request(data))[0], 504)
        self.assertEqual((await self.request(data))[0], 429)
        self.release.set()
        async with asyncio.timeout(1):
            while self.app.state.busy:
                await asyncio.sleep(0.01)
        self.assertEqual((await self.request(data))[0], 200)
