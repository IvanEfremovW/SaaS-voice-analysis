"""Выполнение задания data_provider: запись звонка → полный конвейер модуля → транскрибация в data_provider."""

import json
import logging
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

import httpx
from fastapi import HTTPException

from audio_http import AudioInputValidator
from orchestrator.jobs.execution import JobFailure, execute_job
from orchestrator.jobs.models import JobOptions, JobRequest, resolve_options
from stt import TranscriptionResult
from stt.variants import DemoVariant, load_variants

from .data_provider import DataProviderError
from .interfaces import TaskSource
from .models import ProviderTask

logger = logging.getLogger(__name__)

Transcribe = Callable[[str, Path, dict[str, object]], TranscriptionResult]
MAX_ERROR_LENGTH = 1000


class TaskFailure(RuntimeError):
    """Ошибка, которую повторный запуск задания не исправит."""


@lru_cache(maxsize=1)
def get_variants() -> dict[str, DemoVariant]:
    return {variant.id: variant for variant in load_variants()}


def resolve_task_options(metadata: dict[str, object]) -> JobOptions:
    """
    Настройки конвейера по metadata задания: поля JobRequest, например {"variant_id": "vad_5s"}.
    Неверные параметры дают ValidationError или HTTPException(422).
    """
    options = resolve_options(JobRequest.model_validate({"mode": "pipeline", **metadata}), get_variants())
    if options.mode == "vad":
        raise HTTPException(422, "Режим vad не даёт транскрибации")
    return options


def transcribe_recording(task_id: str, path: Path, metadata: dict[str, object]) -> TranscriptionResult:
    """Полный конвейер модуля (предобработка, VAD, Whisper) с параметрами из metadata задания."""
    options = resolve_task_options(metadata)
    result = execute_job(UUID(task_id), path, options).result
    if result is None:
        raise TaskFailure("Конвейер не вернул транскрибацию")
    return result


def is_temporary(error: Exception) -> bool:
    """data_provider недоступен или сломался: задание нужно повторить позже, а не проваливать."""
    return isinstance(error, httpx.TransportError) or (isinstance(error, DataProviderError) and error.temporary)


def run_task(
    task_id: str,
    source: TaskSource,
    *,
    transcribe: Transcribe = transcribe_recording,
    validator: AudioInputValidator | None = None,
) -> None:
    """
    Выполняет задание TRANSCRIPTION: RUNNING → запись → транскрибация → SUCCEEDED, при ошибке FAILED с причиной.
    Временные ошибки data_provider пробрасываются, чтобы очередь повторила задание позже.
    """
    try:
        task = source.get_task(task_id)
    except DataProviderError as error:
        if error.temporary:
            raise
        # Например, задание удалено вместе со звонком.
        logger.warning("Задание %s недоступно, пропускаю: %s", task_id, error)
        return
    if task.status in ("SUCCEEDED", "FAILED"):
        logger.info("Задание %s уже завершено (%s), пропускаю", task_id, task.status)
        return

    source.set_status(task_id, "RUNNING")
    try:
        source.save_transcription(task.call_id, _transcribe_task(task, source, transcribe, validator))
    except Exception as error:
        if is_temporary(error):
            raise
        logger.exception("Задание %s не выполнено", task_id)
        source.set_status(task_id, "FAILED", _describe(error))
        return
    source.set_status(task_id, "SUCCEEDED")


def _transcribe_task(
    task: ProviderTask, source: TaskSource, transcribe: Transcribe, validator: AudioInputValidator | None,
) -> bytes:
    if task.type != "TRANSCRIPTION":
        raise TaskFailure(f"Воркер выполняет только задания TRANSCRIPTION, а не {task.type}")
    with TemporaryDirectory() as directory:
        path = source.download_recording(task.call_id, Path(directory))
        if validator is not None:
            validator.validate(path)
        result = transcribe(task.id, path, task.metadata)
    # task_id делает документ уникальным: data_provider не хранит два одинаковых файла,
    # а у двух записей тишины одной длины транскрибации совпали бы.
    return json.dumps({"task_id": task.id, **result.model_dump(mode="json")}, ensure_ascii=False).encode()


def _describe(error: Exception) -> str:
    """Причина для пользователя: свои ошибки модуля уже на русском, ошибки библиотек получают русское начало."""
    if isinstance(error, HTTPException):
        message = str(error.detail)
    elif isinstance(error, (TaskFailure, JobFailure, DataProviderError)):
        message = str(error)
    else:
        message = f"Внутренняя ошибка транскрибации ({type(error).__name__}): {error}"
    return message[:MAX_ERROR_LENGTH]
