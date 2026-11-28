"""Celery-воркер заданий data_provider."""

import logging
from functools import lru_cache

from celery import Task

from audio_http import PyAVInputValidator
from orchestrator.jobs.broker import create_celery

from .broker import TASK_NAME
from .config import TaskSettings
from .data_provider import DataProviderClient
from .execution import is_temporary, run_task

logger = logging.getLogger(__name__)
settings = TaskSettings.from_env()
app = create_celery(settings.broker_url)

RETRY_SECONDS = 30


@lru_cache(maxsize=1)
def get_source() -> DataProviderClient:
    return DataProviderClient(settings.data_provider_url)


@app.task(name=TASK_NAME, bind=True, max_retries=20)
def run_data_provider_task(self: Task, task_id: str) -> None:
    try:
        run_task(task_id, get_source(), validator=PyAVInputValidator())
    except Exception as error:
        if not is_temporary(error):
            raise
        logger.warning("data_provider недоступен, задание %s повторится через %s с", task_id, RETRY_SECONDS)
        raise self.retry(exc=error, countdown=RETRY_SECONDS)
