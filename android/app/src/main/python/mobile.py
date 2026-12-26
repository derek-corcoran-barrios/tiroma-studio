"""In-process ASGI transport for Android WebView. No listening port."""
import asyncio
from pathlib import Path

import httpx

from studio.api import create_app
from studio.sample import seed

app = None


def start(home):
    global app
    app = create_app(Path(home), sample=False, background=False)
    if not app.state.library.list():
        seed(app.state.library)


def backup():
    app.state.library.automatic_backups()


async def dispatch(method, url, content_type, body):
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="https://localhost") as client:
        headers = {"content-type": content_type} if content_type else {}
        result = await client.request(method, url, headers=headers, content=body)
        return [result.status_code, result.headers.get("content-type", "").split(";")[0],
                result.headers.get("content-security-policy", ""), result.content]


def request(method, url, content_type, body_path):
    if not url.startswith("/") or url.startswith("//"):
        raise ValueError("Local requests only")
    body = Path(body_path).read_bytes() if body_path else b""
    return asyncio.run(dispatch(method, url, content_type, body))
