"""Очередь заданий анализа в RabbitMQ через Celery; настройки те же, что у очереди транскрибации."""

from celery import Celery
from kombu import Queue

from interfaces import TaskQueue

QUEUE_NAME = "analysis"
TASK_NAME = "analysis.run_data_provider_task"


def create_celery(broker_url: str) -> Celery:
    app = Celery("analysis", broker=broker_url)
    app.conf.update(
        task_default_queue=QUEUE_NAME,
        task_queues=(Queue(QUEUE_NAME, durable=True),),
        task_default_delivery_mode="persistent",
        task_serializer="json",
        accept_content=["json"],
        task_ignore_result=True,
        # Сообщение подтверждается после выполнения: если воркер упадёт, задание получит другой.
        task_acks_late=True,
        task_reject_on_worker_lost=True,
        worker_prefetch_multiplier=1,
        broker_transport_options={"confirm_publish": True},
        broker_connection_timeout=5,
        # Solo выполняет задачу в потоке брокера и не отвечает на heartbeat, пока ждёт модель.
        broker_heartbeat=0,
    )
    return app


class CeleryTaskQueue(TaskQueue):
    def __init__(self, app: Celery) -> None:
        self.app = app

    def publish(self, task_id: str) -> None:
        self.app.send_task(TASK_NAME, args=[task_id], task_id=task_id, retry=False, confirm_timeout=5)
