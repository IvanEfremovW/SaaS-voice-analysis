"""Текст звонка для модели из JSON транскрибации, который сохраняет модуль транскрибации."""

from typing import Any


def format_transcript(document: dict[str, Any]) -> str:
    """Фразы строками «[мм:сс] текст»; если фраз нет — весь текст одной строкой."""
    lines = [
        f"[{_clock(utterance.get('start'))}] {str(utterance.get('text', '')).strip()}"
        for utterance in document.get("utterances") or []
        if isinstance(utterance, dict) and str(utterance.get("text", "")).strip()
    ]
    return "\n".join(lines) if lines else str(document.get("text") or "").strip()


def _clock(seconds: object) -> str:
    total = int(seconds) if isinstance(seconds, (int, float)) and seconds >= 0 else 0
    return f"{total // 60:02d}:{total % 60:02d}"
