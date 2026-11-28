"""HTTP-адаптер data_provider: задания, записи звонков и транскрибации."""

from pathlib import Path
from urllib.parse import quote

import httpx

from .interfaces import TaskSource
from .models import ProviderTask, TaskStatus, TaskType


class DataProviderError(RuntimeError):
    """Ответ data_provider с ошибкой. 5xx считается временной ошибкой: запрос стоит повторить позже."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status

    @property
    def temporary(self) -> bool:
        return self.status >= 500


class DataProviderClient(TaskSource):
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

    def download_recording(self, call_id: str, directory: Path) -> Path:
        file_id = self._request("GET", f"/calls/{quote(call_id)}").json()["call"]["fileId"]
        name = self._request("GET", f"/files/{quote(file_id)}").json()["file"]["name"]
        # Расширение помогает декодеру; сам формат data_provider проверил при загрузке.
        path = directory / f"recording{Path(name).suffix.lower()}"
        with self._client.stream("GET", f"/files/{quote(file_id)}/content") as response:
            if response.is_error:
                response.read()
                raise _error(response)
            with path.open("wb") as output:
                for chunk in response.iter_bytes():
                    output.write(chunk)
        return path

    def save_transcription(self, call_id: str, document: bytes) -> None:
        # Транскрибация может остаться от попытки, прерванной до завершения задания.
        transcriptions = self._request("GET", "/transcriptions", params={"callId": call_id}).json()["transcriptions"]
        for transcription in transcriptions:
            self._request("DELETE", f"/transcriptions/{quote(transcription['id'])}")
        file = self._request(
            "POST", "/files", params={"type": "transcription", "name": f"transcription-{call_id}.json"}, content=document,
        ).json()["file"]
        self._request("POST", "/transcriptions", json={"callId": call_id, "fileId": file["id"]})

    def _request(
        self, method: str, path: str, *, params: dict[str, str] | None = None,
        json: object | None = None, content: bytes | None = None,
    ) -> httpx.Response:
        response = self._client.request(method, path, params=params, json=json, content=content)
        if response.is_error:
            raise _error(response)
        return response


def _error(response: httpx.Response) -> DataProviderError:
    try:
        message = str(response.json().get("error") or "")
    except ValueError:
        message = response.text
    return DataProviderError(response.status_code, message or f"data_provider ответил {response.status_code}")
