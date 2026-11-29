"""Текст звонка для модели из JSON транскрибации, который сохраняет модуль транскрибации."""

from typing import Any

# Стереозапись распознаётся по каналам, и у фразы есть роль говорящего; у моно роль "unknown" или её нет.
SPEAKERS = {"client": "Собеседник", "employee": "Сотрудник"}


def format_transcript(document: dict[str, Any]) -> str:
    """Фразы строками «[мм:сс] Собеседник: текст» (говорящий — если известен); если фраз нет — весь текст одной строкой."""
    lines = [
        f"[{_clock(utterance.get('start'))}] {_speaker(utterance.get('role'))}{str(utterance.get('text', '')).strip()}"
        for utterance in document.get("utterances") or []
        if isinstance(utterance, dict) and str(utterance.get("text", "")).strip()
    ]
    return "\n".join(lines) if lines else str(document.get("text") or "").strip()


def _speaker(role: object) -> str:
    label = SPEAKERS.get(role) if isinstance(role, str) else None
    return f"{label}: " if label else ""


def _clock(seconds: object) -> str:
    total = int(seconds) if isinstance(seconds, (int, float)) and seconds >= 0 else 0
    return f"{total // 60:02d}:{total % 60:02d}"
