import httpx
import openai
import pytest

from errors import AnalysisFailure
from execution import run_task
from models import CategoryScore, Evaluation, Prompt
from tests.fakes import FakeSource, make_task
from worker import MAX_RETRIES, give_up

EVALUATION = Evaluation(scores=[CategoryScore(category="Вежливость", score=8, comment="Поздоровался")], summary="Короткий звонок.")


def evaluate_ok(transcript: str, prompt: Prompt) -> Evaluation:
    assert transcript == "[00:00] Здравствуйте."
    assert prompt.id == "p1"
    return EVALUATION


def test_task_saves_the_analysis_and_succeeds():
    source = FakeSource()
    run_task("t1", source, evaluate=evaluate_ok)
    assert source.statuses == [("RUNNING", None), ("SUCCEEDED", None)]
    assert source.saved == [("c1", "p1", EVALUATION)]


@pytest.mark.parametrize(
    ("source", "reason"),
    [
        (FakeSource(make_task(type="TRANSCRIPTION")), "только задания ANALYSIS"),
        (FakeSource(make_task(metadata={})), 'нет "promptId"'),
        (FakeSource(prompts={}), "Промпт p1 удалён до начала анализа"),
        (FakeSource(document=None), "У звонка нет транскрибации"),
    ],
)
def test_what_a_rerun_would_not_fix_fails_the_task_with_its_reason(source, reason):
    run_task("t1", source, evaluate=evaluate_ok)
    assert source.statuses[0] == ("RUNNING", None)
    status, error = source.statuses[-1]
    assert status == "FAILED" and reason in error
    assert source.saved == []


def test_errors_of_the_model_are_explained_in_russian():
    def rejected(transcript: str, prompt: Prompt) -> Evaluation:
        request = httpx.Request("POST", "http://model/v1/chat/completions")
        raise openai.NotFoundError("model 'qwen' not found", response=httpx.Response(404, request=request), body=None)

    def broken(transcript: str, prompt: Prompt) -> Evaluation:
        raise AnalysisFailure("Модель 3 раза подряд вернула неверный ответ: в ответе нет JSON-объекта")

    for evaluate, reason in [(rejected, "Модель отклонила запрос (404): model 'qwen' not found"), (broken, "3 раза подряд")]:
        source = FakeSource()
        run_task("t1", source, evaluate=evaluate)
        assert source.statuses[-1][0] == "FAILED" and reason in source.statuses[-1][1]


@pytest.mark.parametrize(
    "error",
    [
        httpx.ConnectError("connection refused"),
        openai.APIConnectionError(request=httpx.Request("POST", "http://model/v1/chat/completions")),
    ],
)
def test_an_unreachable_data_provider_or_model_is_left_for_the_queue_to_retry(error):
    def unreachable(transcript: str, prompt: Prompt) -> Evaluation:
        raise error

    source = FakeSource()
    with pytest.raises(type(error)):
        run_task("t1", source, evaluate=unreachable)
    assert source.statuses == [("RUNNING", None)]


def test_finished_or_deleted_task_is_skipped():
    source = FakeSource(make_task(status="FAILED"))
    run_task("t1", source, evaluate=evaluate_ok)
    run_task("deleted", source, evaluate=evaluate_ok)
    assert source.statuses == []


def test_the_last_retry_fails_the_task_instead_of_leaving_it_running():
    source = FakeSource()
    give_up(source, "t1", httpx.ConnectError("connection refused"))
    status, error = source.statuses[-1]
    assert status == "FAILED"
    assert error.startswith(f"Анализ не выполнен за {MAX_RETRIES + 1} попыток: data_provider недоступен")
