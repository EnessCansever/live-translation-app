import os
from pathlib import Path


def enabled(name: str) -> bool:
    value = os.getenv(name, "true").lower()
    if value not in {"true", "false"}:
        raise ValueError(f"Invalid {name}")
    return value == "true"


def model_file(name: str) -> Path:
    path = Path(os.environ[name]).expanduser()
    if not path.is_file():
        raise ValueError(f"Missing {name}")
    return path


def number(name: str, default: float, minimum: float, maximum: float) -> float:
    try:
        value = float(os.getenv(name, str(default)))
    except ValueError:
        raise ValueError(f"Invalid {name}") from None
    if not minimum <= value <= maximum:
        raise ValueError(f"Invalid {name}")
    return value


def port() -> int:
    value = number("SPEECH_PORT", 8001, 1, 65535)
    if not value.is_integer():
        raise ValueError("Invalid SPEECH_PORT")
    return int(value)
