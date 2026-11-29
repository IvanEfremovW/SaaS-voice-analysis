"""Настройки API и воркера заданий data_provider."""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class TaskSettings:
    data_provider_url: str
    broker_url: str

    @classmethod
    def from_env(cls) -> "TaskSettings":
        return cls(
            data_provider_url=os.getenv("DATA_PROVIDER_URL", "http://127.0.0.1:8030"),
            broker_url=os.getenv("CELERY_BROKER_URL", "amqp://transcription:transcription-local@127.0.0.1:5672//"),
        )
