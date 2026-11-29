from functools import lru_cache

from langchain_core.runnables import Runnable
from langchain_openai import ChatOpenAI
from pydantic import SecretStr

from config import LLM_API_KEY, LLM_BASE_URL, LLM_JSON_MODE, LLM_MODEL, LLM_TIMEOUT_SECONDS
from errors import AnalysisFailure


@lru_cache(maxsize=1)
def get_llm() -> Runnable:
    """Адаптер OpenAI-совместимой модели; адрес и модель меняются через переменные окружения."""
    if not LLM_BASE_URL:
        raise AnalysisFailure("Не задан LLM_BASE_URL: неизвестно, к какой модели обращаться")
    llm = ChatOpenAI(
        model=LLM_MODEL,
        base_url=LLM_BASE_URL,
        api_key=SecretStr(LLM_API_KEY or "not-required"),
        temperature=0,
        timeout=LLM_TIMEOUT_SECONDS,
        max_retries=2,
    )
    return llm.bind(response_format={"type": "json_object"}) if LLM_JSON_MODE else llm
