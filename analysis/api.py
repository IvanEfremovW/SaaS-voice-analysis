"""HTTP API анализа: создаёт задание ANALYSIS в data_provider и ставит его в очередь воркеру."""

import logging
from typing import Any

import httpx
from fastapi import Body, FastAPI, HTTPException
from pydantic import ValidationError

from broker import CeleryTaskQueue, create_celery
from config import CELERY_BROKER_URL, DATA_PROVIDER_URL
from data_provider import DataProviderClient, DataProviderError
from interfaces import AnalysisSource, TaskQueue
from models import AnalysisRequest, Prompt, TaskAccepted

logger = logging.getLogger(__name__)


def create_app(source: AnalysisSource | None = None, queue: TaskQueue | None = None) -> FastAPI:
    task_source = source or DataProviderClient(DATA_PROVIDER_URL)
    task_queue = queue or CeleryTaskQueue(create_celery(CELERY_BROKER_URL))

    app = FastAPI(title="Анализ звонков")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.post(
        "/api/v1/calls/{call_id}/analysis", response_model=TaskAccepted, status_code=202,
        responses={
            400: {"description": "Звонка нет в data_provider"},
            409: {"description": "У звонка нет транскрибации или есть незавершённое задание; нет промпта по умолчанию или у промпта нет категорий"},
            422: {"description": "Неверное тело запроса или промпта с таким id нет"},
            502: {"description": "data_provider недоступен"},
            503: {"description": "Очередь недоступна"},
        },
    )
    def request_analysis(call_id: str, body: dict[str, Any] | None = Body(default=None)) -> TaskAccepted:
        """
        Новый анализ звонка. Тело необязательно: {"prompt_id": "..."} выбирает промпт, без него — промпт по умолчанию.
        Старый анализ звонка data_provider удаляет при создании задания.
        """
        try:
            request = AnalysisRequest.model_validate(body or {})
        except ValidationError as error:
            raise HTTPException(422, _describe(error)) from None

        prompt = _find_prompt(task_source, request.prompt_id)
        if not prompt.categories:
            raise HTTPException(409, f"У промпта «{prompt.name}» нет категорий: оценивать звонок не по чему")

        try:
            task = task_source.create_task(call_id, "ANALYSIS", {"promptId": prompt.id})
        except DataProviderError as error:
            raise HTTPException(502 if error.temporary else error.status, str(error)) from None
        except httpx.TransportError:
            raise HTTPException(502, "data_provider недоступен") from None

        try:
            task_queue.publish(task.id)
        except Exception:
            logger.exception("Не удалось поставить задание %s в очередь", task.id)
            # Иначе задание осталось бы QUEUED, и data_provider не принял бы для звонка новое.
            _fail(task_source, task.id, "Очередь заданий недоступна")
            raise HTTPException(503, "Очередь заданий недоступна") from None
        return TaskAccepted(task_id=task.id)

    return app


def _find_prompt(source: AnalysisSource, prompt_id: str | None) -> Prompt:
    try:
        return source.get_prompt(prompt_id) if prompt_id else source.get_default_prompt()
    except DataProviderError as error:
        if error.status == 404 and prompt_id:
            raise HTTPException(422, f"Промпта {prompt_id} нет") from None
        if error.status == 404:
            raise HTTPException(409, "Промпта по умолчанию нет: сначала администратор должен создать промпт") from None
        raise HTTPException(502 if error.temporary else error.status, str(error)) from None
    except httpx.TransportError:
        raise HTTPException(502, "data_provider недоступен") from None


def _fail(source: AnalysisSource, task_id: str, reason: str) -> None:
    try:
        source.set_status(task_id, "FAILED", reason)
    except Exception:
        logger.exception("Задание %s не отмечено как FAILED", task_id)


def _describe(error: ValidationError) -> str:
    # Подробности pydantic остаются на английском: это сообщения библиотеки с именами полей.
    details = "; ".join(
        f"{'.'.join(str(part) for part in item['loc']) or 'body'}: {item['msg']}" for item in error.errors()
    )
    return f"Неверные параметры анализа: {details}"


app = create_app()
