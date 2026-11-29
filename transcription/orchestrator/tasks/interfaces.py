"""Контракты источника заданий и очереди, чтобы их можно было заменить без изменения воркера."""

from pathlib import Path
from typing import Protocol

from .models import ProviderTask, TaskStatus, TaskType


class TaskSource(Protocol):
    """Хранилище заданий и данных звонков (сейчас — data_provider)."""

    def create_task(self, call_id: str, task_type: TaskType, metadata: dict[str, object]) -> ProviderTask:
        """Сохраняет новое задание в статусе QUEUED; metadata хранилище не разбирает."""
        ...

    def get_task(self, task_id: str) -> ProviderTask: ...

    def set_status(self, task_id: str, status: TaskStatus, error: str | None = None) -> None:
        """Переводит задание дальше; статус звонка хранилище меняет само."""
        ...

    def download_recording(self, call_id: str, directory: Path) -> Path:
        """Сохраняет запись звонка в каталог и возвращает путь к файлу."""
        ...

    def save_transcription(self, call_id: str, document: bytes) -> None:
        """Сохраняет JSON транскрибации как единственную транскрибацию звонка."""
        ...


class TaskQueue(Protocol):
    def publish(self, task_id: str) -> None: ...
