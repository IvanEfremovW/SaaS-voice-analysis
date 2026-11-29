import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from orchestrator.jobs.execution import JobFailure
from orchestrator.tasks.api import create_app
from orchestrator.tasks.data_provider import DataProviderClient, DataProviderError
from orchestrator.tasks.execution import run_task
from orchestrator.tasks.models import ProviderTask, TaskStatus, TaskType
from stt import TranscriptionResult

RESULT = TranscriptionResult(text="Здравствуйте", language="ru", language_probability=0.9, duration=2.0, segments=[])


def make_task(**fields: object) -> ProviderTask:
    return ProviderTask.model_validate(
        {"id": "t1", "callId": "c1", "type": "TRANSCRIPTION", "status": "QUEUED", **fields},
    )


class FakeSource:
    """data_provider в памяти."""

    def __init__(
        self, task: ProviderTask | None = None, *, fail_save: Exception | None = None, fail_create: Exception | None = None,
    ) -> None:
        self.task = task or make_task()
        self.fail_save = fail_save
        self.fail_create = fail_create
        self.created: list[tuple[str, str, dict[str, object]]] = []
        self.statuses: list[tuple[TaskStatus, str | None]] = []
        self.saved: list[tuple[str, dict[str, object]]] = []

    def create_task(self, call_id: str, task_type: TaskType, metadata: dict[str, object]) -> ProviderTask:
        if self.fail_create is not None:
            raise self.fail_create
        self.created.append((call_id, task_type, metadata))
        return self.task

    def get_task(self, task_id: str) -> ProviderTask:
        if task_id != self.task.id:
            raise DataProviderError(404, f"Task {task_id} not found")
        return self.task

    def set_status(self, task_id: str, status: TaskStatus, error: str | None = None) -> None:
        self.statuses.append((status, error))

    def download_recording(self, call_id: str, directory: Path) -> Path:
        path = directory / "recording.wav"
        path.write_bytes(b"RIFF")
        return path

    def save_transcription(self, call_id: str, document: bytes) -> None:
        if self.fail_save is not None:
            raise self.fail_save
        self.saved.append((call_id, json.loads(document)))


def transcribe_ok(task_id: str, path: Path, metadata: dict[str, object]) -> TranscriptionResult:
    assert path.read_bytes() == b"RIFF"
    return RESULT


def test_task_saves_transcription_and_succeeds():
    source = FakeSource()
    run_task("t1", source, transcribe=transcribe_ok)

    assert source.statuses == [("RUNNING", None), ("SUCCEEDED", None)]
    call_id, document = source.saved[0]
    assert call_id == "c1"
    assert document["task_id"] == "t1"
    assert document["text"] == "Здравствуйте"
    assert "utterances" in document


def test_failure_is_saved_with_its_reason():
    def broken(task_id: str, path: Path, metadata: dict[str, object]) -> TranscriptionResult:
        raise JobFailure("Не удалось декодировать запись")

    source = FakeSource()
    run_task("t1", source, transcribe=broken)
    assert source.statuses == [("RUNNING", None), ("FAILED", "Не удалось декодировать запись")]
    assert source.saved == []


def test_a_library_error_is_explained_in_russian():
    def crashing(task_id: str, path: Path, metadata: dict[str, object]) -> TranscriptionResult:
        raise RuntimeError("CUDA out of memory")

    source = FakeSource()
    run_task("t1", source, transcribe=crashing)
    assert source.statuses[-1] == ("FAILED", "Внутренняя ошибка транскрибации (RuntimeError): CUDA out of memory")


def test_unknown_variant_fails_before_any_model_is_loaded():
    source = FakeSource(make_task(metadata={"variant_id": "nope"}))
    run_task("t1", source)
    assert source.statuses[-1] == ("FAILED", "Неизвестный variant_id")


def test_only_transcription_tasks_are_run():
    source = FakeSource(make_task(type="ANALYSIS"))
    run_task("t1", source, transcribe=transcribe_ok)
    assert [status for status, _ in source.statuses] == ["RUNNING", "FAILED"]


def test_finished_or_deleted_task_is_skipped():
    source = FakeSource(make_task(status="SUCCEEDED"))
    run_task("t1", source, transcribe=transcribe_ok)
    run_task("deleted", source, transcribe=transcribe_ok)
    assert source.statuses == []


def test_unreachable_data_provider_is_left_for_the_queue_to_retry():
    source = FakeSource(fail_save=httpx.ConnectError("connection refused"))
    with pytest.raises(httpx.ConnectError):
        run_task("t1", source, transcribe=transcribe_ok)
    assert source.statuses == [("RUNNING", None)]


class RecordedQueue:
    def __init__(self, *, available: bool = True) -> None:
        self.available = available
        self.published: list[str] = []

    def publish(self, task_id: str) -> None:
        if not self.available:
            raise ConnectionError("RabbitMQ недоступен")
        self.published.append(task_id)


def test_api_creates_the_task_and_queues_it():
    source, queue = FakeSource(), RecordedQueue()
    client = TestClient(create_app(source, queue))

    response = client.post("/api/v1/calls/c1/transcription")
    assert response.status_code == 202
    assert response.json() == {"task_id": "t1", "status": "queued"}
    assert source.created == [("c1", "TRANSCRIPTION", {})]
    assert queue.published == ["t1"]

    client.post("/api/v1/calls/c1/transcription", json={"variant_id": "vad_5s_beam1", "beam_size": 2})
    assert source.created[-1] == ("c1", "TRANSCRIPTION", {"variant_id": "vad_5s_beam1", "beam_size": 2})

    client.post("/api/v1/calls/c1/transcription", json={"channel_mode": "mix", "employee_channel": "left"})
    assert source.created[-1] == ("c1", "TRANSCRIPTION", {"channel_mode": "mix", "employee_channel": "left"})


def test_transcription_openapi_lists_channel_options():
    schema = create_app(FakeSource(), RecordedQueue()).openapi()
    body = schema["paths"]["/api/v1/calls/{call_id}/transcription"]["post"]["requestBody"]
    options = body["content"]["application/json"]["schema"]["properties"]
    assert options["channel_mode"]["default"] == "separate"
    assert set(options["channel_mode"]["enum"]) == {"separate", "mix"}
    assert set(options["employee_channel"]["anyOf"][0]["enum"]) == {"left", "right"}


@pytest.mark.parametrize("options", [{"variant_id": "nope"}, {"unknown": 1}, {"mode": "vad"}])
def test_api_refuses_wrong_options_before_creating_a_task(options):
    source, queue = FakeSource(), RecordedQueue()
    response = TestClient(create_app(source, queue)).post("/api/v1/calls/c1/transcription", json=options)
    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)
    assert source.created == []


@pytest.mark.parametrize(
    ("error", "status"),
    [
        (DataProviderError(409, "Call c1 already has an unfinished task t0"), 409),
        (DataProviderError(400, "Call c9 does not exist"), 400),
        (DataProviderError(500, "Internal server error"), 502),
        (httpx.ConnectError("connection refused"), 502),
    ],
)
def test_api_passes_on_why_data_provider_did_not_create_the_task(error, status):
    queue = RecordedQueue()
    response = TestClient(create_app(FakeSource(fail_create=error), queue)).post("/api/v1/calls/c1/transcription")
    assert response.status_code == status
    assert queue.published == []


def test_api_fails_the_task_when_the_queue_is_down():
    source = FakeSource()
    response = TestClient(create_app(source, RecordedQueue(available=False))).post("/api/v1/calls/c1/transcription")
    assert response.status_code == 503
    assert source.statuses == [("FAILED", "Очередь заданий недоступна")]


def data_provider(handler) -> DataProviderClient:
    return DataProviderClient("http://data-provider", transport=httpx.MockTransport(handler))


def test_client_reads_tasks_and_passes_on_errors():
    task = {"id": "t1", "callId": "c1", "type": "TRANSCRIPTION", "status": "QUEUED", "metadata": {}, "error": None}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            return httpx.Response(200, json={"task": task})
        if request.method == "POST":
            assert json.loads(request.content) == {"callId": "c1", "type": "TRANSCRIPTION", "metadata": {"beam_size": 2}}
            return httpx.Response(201, json={"task": task})
        assert json.loads(request.content) == {"status": "RUNNING"}
        return httpx.Response(409, json={"error": "Task t1 can't go from SUCCEEDED to RUNNING"})

    client = data_provider(handler)
    assert client.create_task("c1", "TRANSCRIPTION", {"beam_size": 2}).id == "t1"
    assert client.get_task("t1").call_id == "c1"
    with pytest.raises(DataProviderError) as error:
        client.set_status("t1", "RUNNING")
    assert error.value.status == 409
    assert not error.value.temporary
    assert "SUCCEEDED" in str(error.value)


def test_client_downloads_the_recording_and_replaces_the_transcription(tmp_path):
    requests: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(f"{request.method} {request.url.path}")
        match request.method, request.url.path:
            case "GET", "/calls/c1":
                return httpx.Response(200, json={"call": {"id": "c1", "fileId": "f1"}})
            case "GET", "/files/f1":
                return httpx.Response(200, json={"file": {"id": "f1", "name": "Звонок.WAV"}})
            case "GET", "/files/f1/content":
                return httpx.Response(200, content=b"RIFFdata")
            case "GET", "/transcriptions":
                assert request.url.params["callId"] == "c1"
                return httpx.Response(200, json={"transcriptions": [{"id": "old"}]})
            case "DELETE", _:
                return httpx.Response(204)
            case "POST", "/files":
                assert request.url.params["type"] == "transcription"
                return httpx.Response(201, json={"file": {"id": "f2"}})
            case "POST", "/transcriptions":
                assert json.loads(request.content) == {"callId": "c1", "fileId": "f2"}
                return httpx.Response(201, json={"transcription": {"id": "new"}})
        return httpx.Response(500, json={"error": "unexpected request"})

    client = data_provider(handler)
    path = client.download_recording("c1", tmp_path)
    assert path.name == "recording.wav"
    assert path.read_bytes() == b"RIFFdata"

    client.save_transcription("c1", b'{"text": ""}')
    assert requests[-4:] == ["GET /transcriptions", "DELETE /transcriptions/old", "POST /files", "POST /transcriptions"]
