"""Celery-воркер заданий анализа."""

import logging
from functools import lru_cache

from celery import Task

from broker import TASK_NAME, create_celery
from config import CELERY_BROKER_URL, DATA_PROVIDER_URL
from data_provider import DataProviderClient
from execution import describe, is_temporary, run_task
from interfaces import AnalysisSource

logger = logging.getLogger(__name__)
app = create_celery(CELERY_BROKER_URL)

RETRY_SECONDS = 30
MAX_RETRIES = 20


@lru_cache(maxsize=1)
def get_source() -> DataProviderClient:
    return DataProviderClient(DATA_PROVIDER_URL)


@app.task(name=TASK_NAME, bind=True, max_retries=MAX_RETRIES)
def run_data_provider_task(self: Task, task_id: str) -> None:
    try:
        run_task(task_id, get_source())
    except Exception as error:
        if not is_temporary(error):
            raise
        if self.request.retries >= MAX_RETRIES:
            give_up(get_source(), task_id, error)
            raise
        logger.warning("Задание %s повторится через %s с: %s", task_id, RETRY_SECONDS, describe(error))
        raise self.retry(exc=error, countdown=RETRY_SECONDS)


def give_up(source: AnalysisSource, task_id: str, error: Exception) -> None:
    """Последняя попытка не удалась: без этого задание навсегда осталось бы RUNNING и не пускало новое."""
    reason = f"Анализ не выполнен за {MAX_RETRIES + 1} попыток: {describe(error)}"
    try:
        source.set_status(task_id, "FAILED", reason)
    except Exception:
        logger.exception("Задание %s не отмечено как FAILED", task_id)
