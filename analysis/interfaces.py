"""Контракты хранилища и очереди, чтобы их можно было заменить (например, в тестах) без изменения API и воркера."""

from typing import Any, Protocol

from models import Evaluation, Prompt, ProviderTask, TaskStatus, TaskType


class AnalysisSource(Protocol):
    """Хранилище заданий, промптов, транскрибаций и анализов (сейчас — data_provider)."""

    def create_task(self, call_id: str, task_type: TaskType, metadata: dict[str, object]) -> ProviderTask:
        """Сохраняет новое задание в статусе QUEUED; metadata хранилище не разбирает."""
        ...

    def get_task(self, task_id: str) -> ProviderTask: ...

    def set_status(self, task_id: str, status: TaskStatus, error: str | None = None) -> None: ...

    def get_prompt(self, prompt_id: str) -> Prompt: ...

    def get_default_prompt(self) -> Prompt: ...

    def get_transcription(self, call_id: str) -> dict[str, Any] | None:
        """JSON транскрибации звонка, None если её нет."""
        ...

    def save_analysis(self, call_id: str, prompt_id: str, evaluation: Evaluation) -> None:
        """Сохраняет анализ как единственный анализ звонка."""
        ...


class TaskQueue(Protocol):
    def publish(self, task_id: str) -> None: ...
