"""Выполнение задания ANALYSIS: транскрибация и промпт из data_provider → модель → анализ в data_provider."""

import logging
from collections.abc import Callable

import httpx
import openai

from data_provider import DataProviderError
from errors import AnalysisFailure
from generate import evaluate_transcript
from interfaces import AnalysisSource
from models import Evaluation, Prompt, ProviderTask
from transcript import format_transcript

logger = logging.getLogger(__name__)

Evaluate = Callable[[str, Prompt], Evaluation]
MAX_ERROR_LENGTH = 1000


def is_temporary(error: Exception) -> bool:
    """data_provider или модель недоступны либо перегружены: задание нужно повторить позже, а не проваливать."""
    if isinstance(error, DataProviderError):
        return error.temporary
    return isinstance(
        error, (httpx.TransportError, openai.APIConnectionError, openai.RateLimitError, openai.InternalServerError),
    )


def run_task(task_id: str, source: AnalysisSource, *, evaluate: Evaluate = evaluate_transcript) -> None:
    """
    RUNNING → оценка звонка моделью → анализ сохранён → SUCCEEDED; при ошибке FAILED с причиной.
    Временные ошибки пробрасываются, чтобы очередь повторила задание позже.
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
        prompt, evaluation = _analyse(task, source, evaluate)
        source.save_analysis(task.call_id, prompt.id, evaluation)
    except Exception as error:
        if is_temporary(error):
            raise
        logger.exception("Задание %s не выполнено", task_id)
        source.set_status(task_id, "FAILED", describe(error))
        return
    source.set_status(task_id, "SUCCEEDED")


def _analyse(task: ProviderTask, source: AnalysisSource, evaluate: Evaluate) -> tuple[Prompt, Evaluation]:
    if task.type != "ANALYSIS":
        raise AnalysisFailure(f"Воркер анализа выполняет только задания ANALYSIS, а не {task.type}")
    prompt_id = task.metadata.get("promptId")
    if not isinstance(prompt_id, str) or not prompt_id:
        raise AnalysisFailure('В metadata задания нет "promptId"')
    try:
        prompt = source.get_prompt(prompt_id)
    except DataProviderError as error:
        if error.status == 404:
            raise AnalysisFailure(f"Промпт {prompt_id} удалён до начала анализа") from None
        raise
    document = source.get_transcription(task.call_id)
    if document is None:
        raise AnalysisFailure("У звонка нет транскрибации")
    return prompt, evaluate(format_transcript(document), prompt)


def describe(error: Exception) -> str:
    """Причина для пользователя: свои ошибки модуля уже на русском, остальные получают русское начало."""
    if isinstance(error, (AnalysisFailure, DataProviderError)):
        message = str(error)
    elif isinstance(error, httpx.TransportError):
        message = f"data_provider недоступен: {error}"
    elif isinstance(error, openai.APIConnectionError):
        message = f"Модель недоступна: {error}"
    elif isinstance(error, openai.APIStatusError):
        message = f"Модель отклонила запрос ({error.status_code}): {error.message}"
    else:
        message = f"Внутренняя ошибка анализа ({type(error).__name__}): {error}"
    return message[:MAX_ERROR_LENGTH]
