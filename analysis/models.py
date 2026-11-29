"""Данные data_provider в том виде, в каком их читают API и воркер, и ответы самого модуля."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

TaskType = Literal["TRANSCRIPTION", "ANALYSIS"]
TaskStatus = Literal["QUEUED", "RUNNING", "SUCCEEDED", "FAILED"]


class ProviderTask(BaseModel):
    """Один запуск обработки звонка. У задания ANALYSIS в metadata лежит {"promptId": "..."}."""

    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    id: str
    call_id: str = Field(alias="callId")
    type: TaskType
    status: TaskStatus
    metadata: dict[str, object] = Field(default_factory=dict)


class Category(BaseModel):
    """То, по чему модель оценивает звонок от 0 до 10."""

    model_config = ConfigDict(extra="ignore")

    id: str
    name: str
    description: str = ""


class Prompt(BaseModel):
    """Инструкции модели от администратора и категории оценки."""

    model_config = ConfigDict(extra="ignore")

    id: str
    name: str
    text: str = ""
    categories: list[Category] = Field(default_factory=list)


class AnalysisRequest(BaseModel):
    """Тело запроса на анализ; без prompt_id звонок оценивается по промпту по умолчанию."""

    model_config = ConfigDict(extra="forbid")

    prompt_id: str | None = Field(default=None, min_length=1)


class TaskAccepted(BaseModel):
    task_id: str
    status: Literal["queued"] = "queued"


class CategoryScore(BaseModel):
    category: str
    score: int
    comment: str = ""


class Evaluation(BaseModel):
    """Ответ модели после проверки: по одной оценке на каждую категорию промпта, в их порядке."""

    scores: list[CategoryScore]
    summary: str
