"""HTTP-адаптер data_provider: задания, промпты, транскрибации и анализы."""

from typing import Any
from urllib.parse import quote

import httpx

from interfaces import AnalysisSource
from models import Evaluation, Prompt, ProviderTask, TaskStatus, TaskType


class DataProviderError(RuntimeError):
    """Ответ data_provider с ошибкой. 5xx считается временной ошибкой: запрос стоит повторить позже."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status

    @property
    def temporary(self) -> bool:
        return self.status >= 500


class DataProviderClient(AnalysisSource):
    def __init__(self, base_url: str, *, timeout: float = 60.0, transport: httpx.BaseTransport | None = None) -> None:
        self._client = httpx.Client(base_url=base_url, timeout=timeout, transport=transport)

    def close(self) -> None:
        self._client.close()

    def create_task(self, call_id: str, task_type: TaskType, metadata: dict[str, object]) -> ProviderTask:
        body = {"callId": call_id, "type": task_type, "metadata": metadata}
        return ProviderTask.model_validate(self._request("POST", "/tasks", json=body).json()["task"])

    def get_task(self, task_id: str) -> ProviderTask:
        return ProviderTask.model_validate(self._request("GET", f"/tasks/{quote(task_id)}").json()["task"])

    def set_status(self, task_id: str, status: TaskStatus, error: str | None = None) -> None:
        body: dict[str, str] = {"status": status}
        if error is not None:
            body["error"] = error
        self._request("PATCH", f"/tasks/{quote(task_id)}", json=body)

    def get_prompt(self, prompt_id: str) -> Prompt:
        return Prompt.model_validate(self._request("GET", f"/prompts/{quote(prompt_id)}").json()["prompt"])

    def get_default_prompt(self) -> Prompt:
        return Prompt.model_validate(self._request("GET", "/prompts/default").json()["prompt"])

    def get_transcription(self, call_id: str) -> dict[str, Any] | None:
        transcriptions = self._request("GET", "/transcriptions", params={"callId": call_id}).json()["transcriptions"]
        if not transcriptions:
            return None
        return self._request("GET", f"/transcriptions/{quote(transcriptions[0]['id'])}/content").json()

    def save_analysis(self, call_id: str, prompt_id: str, evaluation: Evaluation) -> None:
        # Анализ может остаться от попытки, прерванной до завершения задания.
        for analysis in self._request("GET", "/analyses", params={"callId": call_id}).json()["analyses"]:
            self._request("DELETE", f"/analyses/{quote(analysis['id'])}")
        body = {"callId": call_id, "promptId": prompt_id, **evaluation.model_dump()}
        self._request("POST", "/analyses", json=body)

    def _request(
        self, method: str, path: str, *, params: dict[str, str] | None = None, json: object | None = None,
    ) -> httpx.Response:
        response = self._client.request(method, path, params=params, json=json)
        if response.is_error:
            raise _error(response)
        return response


def _error(response: httpx.Response) -> DataProviderError:
    try:
        message = str(response.json().get("error") or "")
    except ValueError:
        message = response.text
    return DataProviderError(response.status_code, message or f"data_provider ответил {response.status_code}")
