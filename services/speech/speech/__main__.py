import uvicorn

from .app import create_app
from .config import port

if __name__ == "__main__":
    uvicorn.run(
        create_app(),
        host="127.0.0.1",
        port=port(),
        workers=1,
        access_log=False,
        proxy_headers=False,
    )
