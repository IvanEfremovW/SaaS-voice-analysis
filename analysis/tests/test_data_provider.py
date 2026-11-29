import json

import httpx
import pytest

from data_provider import DataProviderClient, DataProviderError
from models import CategoryScore, Evaluation

PROMPT = {
    "id": "p1", "name": "Продажи", "text": "Оцени звонок.", "isDefault": True,
    "categories": [{"id": "c1", "promptId": "p1", "name": "Вежливость", "description": "", "createdAt": "x", "updatedAt": "x"}],
}


def client(handler) -> DataProviderClient:
    return DataProviderClient("http://data-provider", transport=httpx.MockTransport(handler))


def test_reads_prompts_and_the_transcription():
    def handler(request: httpx.Request) -> httpx.Response:
        match request.url.path:
            case "/prompts/default" | "/prompts/p1":
                return httpx.Response(200, json={"prompt": PROMPT})
            case "/transcriptions":
                if request.url.params["callId"] == "none":
                    return httpx.Response(200, json={"transcriptions": []})
                return httpx.Response(200, json={"transcriptions": [{"id": "tr1"}]})
            case "/transcriptions/tr1/content":
                return httpx.Response(200, json={"text": "Здравствуйте."})
        return httpx.Response(500, json={"error": "unexpected request"})

    provider = client(handler)
    assert provider.get_default_prompt().categories[0].name == "Вежливость"
    assert provider.get_prompt("p1").text == "Оцени звонок."
    assert provider.get_transcription("c1") == {"text": "Здравствуйте."}
    assert provider.get_transcription("none") is None


def test_replaces_a_leftover_analysis_when_saving():
    requests: list[str] = []
    posted: list[object] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(f"{request.method} {request.url.path}")
        match request.method, request.url.path:
            case "GET", "/analyses":
                return httpx.Response(200, json={"analyses": [{"id": "old"}]})
            case "DELETE", "/analyses/old":
                return httpx.Response(204)
            case "POST", "/analyses":
                posted.append(json.loads(request.content))
                return httpx.Response(201, json={"analysis": {"id": "new"}})
        return httpx.Response(500, json={"error": "unexpected request"})

    evaluation = Evaluation(scores=[CategoryScore(category="Вежливость", score=8, comment="Поздоровался")], summary="Итог.")
    client(handler).save_analysis("c1", "p1", evaluation)

    assert requests == ["GET /analyses", "DELETE /analyses/old", "POST /analyses"]
    assert posted == [{
        "callId": "c1", "promptId": "p1",
        "scores": [{"category": "Вежливость", "score": 8, "comment": "Поздоровался"}], "summary": "Итог.",
    }]


def test_passes_on_the_error_of_data_provider():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(409, json={"error": "Задание t1 не может перейти из SUCCEEDED в RUNNING"})

    with pytest.raises(DataProviderError) as error:
        client(handler).set_status("t1", "RUNNING")
    assert error.value.status == 409
    assert not error.value.temporary
    assert "SUCCEEDED" in str(error.value)
