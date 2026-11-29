"""data_provider и очередь в памяти для тестов."""

from typing import Any

from data_provider import DataProviderError
from models import Category, Evaluation, Prompt, ProviderTask, TaskStatus, TaskType

PROMPT = Prompt(id="p1", name="Продажи", text="", categories=[Category(id="c1", name="Вежливость")])
DOCUMENT = {"text": "Здравствуйте.", "utterances": [{"text": "Здравствуйте.", "start": 0.0, "end": 1.0}]}


def make_task(**fields: object) -> ProviderTask:
    return ProviderTask.model_validate(
        {"id": "t1", "callId": "c1", "type": "ANALYSIS", "status": "QUEUED", "metadata": {"promptId": "p1"}, **fields},
    )


class FakeSource:
    def __init__(
        self,
        task: ProviderTask | None = None,
        *,
        prompts: dict[str, Prompt] | None = None,
        document: dict[str, Any] | None = DOCUMENT,
        fail_create: Exception | None = None,
        fail_save: Exception | None = None,
    ) -> None:
        self.task = task or make_task()
        self.prompts = {"p1": PROMPT} if prompts is None else prompts
        self.document = document
        self.fail_create = fail_create
        self.fail_save = fail_save
        self.created: list[tuple[str, str, dict[str, object]]] = []
        self.statuses: list[tuple[TaskStatus, str | None]] = []
        self.saved: list[tuple[str, str, Evaluation]] = []

    def create_task(self, call_id: str, task_type: TaskType, metadata: dict[str, object]) -> ProviderTask:
        if self.fail_create is not None:
            raise self.fail_create
        self.created.append((call_id, task_type, metadata))
        return self.task

    def get_task(self, task_id: str) -> ProviderTask:
        if task_id != self.task.id:
            raise DataProviderError(404, f"Задание {task_id} не найдено")
        return self.task

    def set_status(self, task_id: str, status: TaskStatus, error: str | None = None) -> None:
        self.statuses.append((status, error))

    def get_prompt(self, prompt_id: str) -> Prompt:
        if prompt_id not in self.prompts:
            raise DataProviderError(404, f"Промпт {prompt_id} не найден")
        return self.prompts[prompt_id]

    def get_default_prompt(self) -> Prompt:
        if not self.prompts:
            raise DataProviderError(404, "Промпта по умолчанию нет")
        return next(iter(self.prompts.values()))

    def get_transcription(self, call_id: str) -> dict[str, Any] | None:
        return self.document

    def save_analysis(self, call_id: str, prompt_id: str, evaluation: Evaluation) -> None:
        if self.fail_save is not None:
            raise self.fail_save
        self.saved.append((call_id, prompt_id, evaluation))


class RecordedQueue:
    def __init__(self, *, available: bool = True) -> None:
        self.available = available
        self.published: list[str] = []

    def publish(self, task_id: str) -> None:
        if not self.available:
            raise ConnectionError("RabbitMQ недоступен")
        self.published.append(task_id)
