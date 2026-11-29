"""Публикация заданий data_provider в очередь Celery (та же очередь и настройки, что у jobs)."""

from celery import Celery

from .interfaces import TaskQueue

TASK_NAME = "orchestrator.run_data_provider_task"


class CeleryTaskQueue(TaskQueue):
    def __init__(self, app: Celery) -> None:
        self.app = app

    def publish(self, task_id: str) -> None:
        self.app.send_task(TASK_NAME, args=[task_id], task_id=task_id, retry=False, confirm_timeout=5)
