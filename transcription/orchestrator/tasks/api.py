"""HTTP API транскрибации: создаёт задание в data_provider и ставит его в очередь воркеру."""

import logging
from typing import Any

import httpx
from fastapi import Body, FastAPI, HTTPException
from pydantic import ValidationError

from orchestrator.jobs.broker import create_celery
from orchestrator.jobs.models import JobRequest

from .broker import CeleryTaskQueue
from .config import TaskSettings
from .data_provider import DataProviderClient, DataProviderError
from .execution import resolve_task_options
from .interfaces import TaskQueue, TaskSource
from .models import TaskAccepted

logger = logging.getLogger(__name__)


def create_app(source: TaskSource | None = None, queue: TaskQueue | None = None) -> FastAPI:
    settings = TaskSettings.from_env()
    task_source = source or DataProviderClient(settings.data_provider_url)
    task_queue = queue or CeleryTaskQueue(create_celery(settings.broker_url))

    app = FastAPI(title="Транскрибация звонков")

    @app.post(
        "/api/v1/calls/{call_id}/transcription", response_model=TaskAccepted, status_code=202,
        openapi_extra={"requestBody": {"content": {"application/json": {
            "schema": JobRequest.model_json_schema(),
        }}}},
        responses={
            400: {"description": "Звонка нет в data_provider"},
            409: {"description": "У звонка уже есть незавершённое задание"},
            422: {"description": "Неверные параметры конвейера"},
            502: {"description": "data_provider недоступен"},
            503: {"description": "Очередь недоступна"},
        },
    )
    def request_transcription(call_id: str, options: dict[str, Any] | None = Body(default=None)) -> TaskAccepted:
        """
        Новая транскрибация звонка. Тело — необязательные параметры конвейера (поля JobRequest,
        например {"variant_id": "vad_5s"}); они сохраняются в metadata задания.
        Старую транскрибацию звонка data_provider удаляет при создании задания.
        """
        metadata: dict[str, object] = dict(options or {})
        try:
            resolve_task_options(metadata)
        except ValidationError as error:
            raise HTTPException(422, _describe(error)) from None

        try:
            task = task_source.create_task(call_id, "TRANSCRIPTION", metadata)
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


def _fail(source: TaskSource, task_id: str, reason: str) -> None:
    try:
        source.set_status(task_id, "FAILED", reason)
    except Exception:
        logger.exception("Задание %s не отмечено как FAILED", task_id)


def _describe(error: ValidationError) -> str:
    # Подробности pydantic остаются на английском: это сообщения библиотеки с именами полей.
    details = "; ".join(
        f"{'.'.join(str(part) for part in item['loc']) or 'body'}: {item['msg']}" for item in error.errors()
    )
    return f"Неверные параметры конвейера: {details}"


app = create_app()
