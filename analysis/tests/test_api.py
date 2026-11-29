import httpx
import pytest
from fastapi.testclient import TestClient

from api import create_app
from data_provider import DataProviderError
from models import Category, Prompt
from tests.fakes import PROMPT, FakeSource, RecordedQueue

URL = "/api/v1/calls/c1/analysis"


def test_creates_the_task_with_the_default_prompt_and_queues_it():
    source, queue = FakeSource(), RecordedQueue()
    response = TestClient(create_app(source, queue)).post(URL)
    assert response.status_code == 202
    assert response.json() == {"task_id": "t1", "status": "queued"}
    assert source.created == [("c1", "ANALYSIS", {"promptId": "p1"})]
    assert queue.published == ["t1"]


def test_a_chosen_prompt_is_used_instead_of_the_default():
    other = Prompt(id="p2", name="Поддержка", categories=[Category(id="c9", name="Тон")])
    source = FakeSource(prompts={"p1": PROMPT, "p2": other})
    response = TestClient(create_app(source, RecordedQueue())).post(URL, json={"prompt_id": "p2"})
    assert response.status_code == 202
    assert source.created == [("c1", "ANALYSIS", {"promptId": "p2"})]


@pytest.mark.parametrize(
    ("source", "body", "status", "reason"),
    [
        (FakeSource(), {"prompt_id": "nope"}, 422, "Промпта nope нет"),
        (FakeSource(), {"promptId": "p1"}, 422, "Неверные параметры анализа"),
        (FakeSource(prompts={}), None, 409, "Промпта по умолчанию нет"),
        (FakeSource(prompts={"p1": PROMPT.model_copy(update={"categories": []})}), None, 409, "нет категорий"),
    ],
)
def test_refuses_before_creating_a_task(source, body, status, reason):
    response = TestClient(create_app(source, RecordedQueue())).post(URL, json=body)
    assert response.status_code == status
    assert reason in response.json()["detail"]
    assert source.created == []


@pytest.mark.parametrize(
    ("error", "status"),
    [
        (DataProviderError(409, "У звонка c1 нет транскрибации для анализа"), 409),
        (DataProviderError(409, "У звонка c1 уже есть незавершённое задание t0"), 409),
        (DataProviderError(400, "Звонка c9 нет"), 400),
        (DataProviderError(500, "Внутренняя ошибка сервера"), 502),
        (httpx.ConnectError("connection refused"), 502),
    ],
)
def test_passes_on_why_data_provider_did_not_create_the_task(error, status):
    queue = RecordedQueue()
    response = TestClient(create_app(FakeSource(fail_create=error), queue)).post(URL)
    assert response.status_code == status
    assert queue.published == []


def test_fails_the_task_when_the_queue_is_down():
    source = FakeSource()
    response = TestClient(create_app(source, RecordedQueue(available=False))).post(URL)
    assert response.status_code == 503
    assert source.statuses == [("FAILED", "Очередь заданий недоступна")]
