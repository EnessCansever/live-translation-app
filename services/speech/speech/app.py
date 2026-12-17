import asyncio
import logging
from collections.abc import AsyncIterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, asynccontextmanager
from time import perf_counter

from fastapi import FastAPI, Request, Response
from starlette.middleware.base import RequestResponseEndpoint

from .config import enabled, number
from .providers import Loader, Synthesize, load_kokoro, load_piper
from .routes import error, router

logger = logging.getLogger("uvicorn.error")


def create_app(loaders: dict[str, Loader] | None = None) -> FastAPI:
    if loaders is None:
        loaders = {"en": load_kokoro, "tr": load_piper}

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        providers: dict[str, Synthesize] = {}
        app.state.providers = providers
        app.state.timeout = number("SYNTHESIS_TIMEOUT_SECONDS", 10, 0.01, 120)
        app.state.busy = False
        executor = ThreadPoolExecutor(max_workers=1)
        app.state.executor = executor
        with ExitStack() as resources:
            try:
                for language, loader in loaders.items():
                    flag = "KOKORO_ENABLED" if language == "en" else "PIPER_ENABLED"
                    start = perf_counter()
                    try:
                        if not enabled(flag):
                            continue
                        providers[language] = await asyncio.get_running_loop().run_in_executor(
                            executor, loader, resources
                        )
                    except Exception:
                        logger.error("Provider %s unavailable", language)
                    else:
                        elapsed = (perf_counter() - start) * 1000
                        logger.info("Provider %s loaded in %.1f ms", language, elapsed)
                yield
            finally:
                await asyncio.to_thread(executor.shutdown, wait=True, cancel_futures=True)
                providers.clear()

    app = FastAPI(lifespan=lifespan, openapi_url=None, redirect_slashes=False)

    @app.middleware("http")
    async def local_only(request: Request, call_next: RequestResponseEndpoint) -> Response:
        headers = request.headers
        if (
            headers.get("host", "").partition(":")[0] != "127.0.0.1"
            or "origin" in headers
            or "sec-fetch-site" in headers
        ):
            return error("forbidden", 403)
        if request.url.query:
            return error("invalid_request", 400)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(router)
    return app
