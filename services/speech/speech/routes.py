import asyncio
from typing import Literal, Self

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from starlette.requests import ClientDisconnect

router = APIRouter()
MAX_BODY = 8192


class SynthesisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    text: str = Field(min_length=1, max_length=500)
    language: Literal["en", "tr"]
    voice: Literal["am_fenrir", "am_michael"] | None = None

    @model_validator(mode="after")
    def validate_fields(self) -> Self:
        if not self.text.strip() or "\x00" in self.text:
            raise ValueError("Invalid text")
        if "voice" in self.model_fields_set and (self.language != "en" or self.voice is None):
            raise ValueError("Invalid voice")
        return self


def error(code: str, status: int) -> JSONResponse:
    return JSONResponse({"error": code}, status_code=status)


@router.get("/health")
async def health(request: Request) -> JSONResponse:
    providers = request.app.state.providers
    return JSONResponse({
        "status": "ok" if providers else "unavailable",
        "providers": {"kokoro": "en" in providers, "piper": "tr" in providers},
    })


@router.post("/synthesize")
async def synthesize(request: Request) -> Response:
    media_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if media_type != "application/json" or "content-encoding" in request.headers:
        return error("expected_json", 415)

    # Bound chunked requests before parsing JSON or constructing validation errors.
    body = bytearray()
    try:
        async with asyncio.timeout(5):
            async for chunk in request.stream():
                if len(body) + len(chunk) > MAX_BODY:
                    return error("body_too_large", 413)
                body.extend(chunk)
        data = SynthesisRequest.model_validate_json(body)
    except TimeoutError:
        return error("request_timeout", 408)
    except (ClientDisconnect, ValidationError):
        return error("invalid_request", 400)

    state = request.app.state
    provider = state.providers.get(data.language)
    if provider is None:
        return error("provider_unavailable", 503)

    # Only native completion frees the slot, even if the awaiting request goes away.
    if state.busy:
        return error("busy", 429)

    def release(job: asyncio.Future[bytes]) -> None:
        state.busy = False
        if not job.cancelled():
            job.exception()  # Observe failures even after a timeout or disconnect.

    job = asyncio.get_running_loop().run_in_executor(
        state.executor, provider, data.text.strip(), data.voice
    )
    state.busy = True
    job.add_done_callback(release)
    done, _ = await asyncio.wait({job}, timeout=state.timeout)
    if not done:
        return error("synthesis_timeout", 504)
    try:
        audio = job.result()
    except Exception:
        return error("synthesis_failed", 500)
    return Response(audio, media_type="audio/wav")
