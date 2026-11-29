"""Настройки модуля анализа. В Docker их задаёт docker-compose.yml, вне Docker — файл .env рядом (см. .env.example)."""

import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

DATA_PROVIDER_URL = os.getenv("DATA_PROVIDER_URL", "http://127.0.0.1:8030")
CELERY_BROKER_URL = os.getenv("CELERY_BROKER_URL", "amqp://transcription:transcription-local@127.0.0.1:5672//")

# OpenAI-совместимый API модели: у заказчика — Qwen, в разработке — Ollama из docker-compose.dev.yml.
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "")
LLM_API_KEY = os.getenv("LLM_API_KEY", "")
LLM_MODEL = os.getenv("LLM_MODEL", "qwen3.6-35b-32k")
LLM_TIMEOUT_SECONDS = float(os.getenv("LLM_TIMEOUT_SECONDS", "240"))
# JSON mode (response_format json_object): сервер отвечает только корректным JSON. Его поддерживает не каждый API.
LLM_JSON_MODE = os.getenv("LLM_JSON_MODE", "false").strip().lower() in {"1", "true", "yes"}
