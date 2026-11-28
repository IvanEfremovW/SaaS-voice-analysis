"""Задание data_provider в том виде, в каком его читают API и воркер."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

TaskType = Literal["TRANSCRIPTION", "ANALYSIS"]
TaskStatus = Literal["QUEUED", "RUNNING", "SUCCEEDED", "FAILED"]


class ProviderTask(BaseModel):
    """
    Один запуск обработки звонка. Для TRANSCRIPTION поле metadata содержит параметры
    из `orchestrator.jobs.models.JobRequest` (например, {"variant_id": "vad_5s"}); пустое — настройки по умолчанию.
    """

    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    id: str
    call_id: str = Field(alias="callId")
    type: TaskType
    status: TaskStatus
    metadata: dict[str, object] = Field(default_factory=dict)


class TaskAccepted(BaseModel):
    task_id: str
    status: Literal["queued"] = "queued"
