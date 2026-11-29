import json
from types import SimpleNamespace

import pytest

from errors import AnalysisFailure
from generate import ATTEMPTS, build_messages, evaluate_transcript, extract_json
from models import Category, Prompt
from transcript import format_transcript

PROMPT = Prompt(
    id="p1",
    name="Продажи",
    text="Особенно важно, чтобы менеджер назвал цену.",
    categories=[
        Category(id="c1", name="Вежливость", description="Поздоровался и попрощался"),
        Category(id="c2", name="Решение вопроса"),
    ],
)
TRANSCRIPT = "[00:00] Здравствуйте, меня зовут Анна.\n[00:04] Цена — 9900 рублей."


class FakeModel:
    """Отвечает заготовленными ответами и запоминает, что получила."""

    def __init__(self, *answers: str) -> None:
        self.answers = list(answers)
        self.calls: list[list[tuple[str, str]]] = []

    def invoke(self, messages: list[tuple[str, str]]) -> SimpleNamespace:
        self.calls.append(messages)
        return SimpleNamespace(content=self.answers.pop(0))


def answer(*scores: tuple[str, object], summary: str = "Клиент узнал цену.") -> str:
    return json.dumps(
        {"scores": [{"category": name, "score": score, "comment": "есть в транскрипте"} for name, score in scores], "summary": summary},
        ensure_ascii=False,
    )


def test_prompt_carries_the_rules_the_admin_text_the_categories_and_the_transcript():
    (role, system), (_, human) = build_messages(TRANSCRIPT, PROMPT)
    assert role == "system"
    assert "Не придумывай реплики" in system
    assert "Особенно важно, чтобы менеджер назвал цену." in system
    assert "- Вежливость: Поздоровался и попрощался\n- Решение вопроса\n" in system
    assert TRANSCRIPT in human


def test_scores_come_back_in_the_order_of_the_categories():
    model = FakeModel(answer(("Решение вопроса", 6), ("вежливость ", 8.0)))
    evaluation = evaluate_transcript(TRANSCRIPT, PROMPT, model)
    assert [(s.category, s.score) for s in evaluation.scores] == [("Вежливость", 8), ("Решение вопроса", 6)]
    assert evaluation.scores[0].comment == "есть в транскрипте"
    assert evaluation.summary == "Клиент узнал цену."


@pytest.mark.parametrize(
    ("wrong", "reason"),
    [
        ("Оценка: 8 из 10", "нет JSON-объекта"),
        (answer(("Вежливость", 8)), "нет оценки категорий «Решение вопроса»"),
        (answer(("Вежливость", 8), ("Решение вопроса", 11)), "от 0 до 10"),
        (answer(("Вежливость", 8), ("Решение вопроса", 7.5)), "от 0 до 10"),
        (answer(("Вежливость", 8), ("Вежливость", 7), ("Решение вопроса", 5)), "оценена дважды"),
        (answer(("Вежливость", 8), ("Скорость", 5), ("Решение вопроса", 5)), "«Скорость» нет в списке"),
        (answer(("Вежливость", 8), ("Решение вопроса", 5), summary=" "), '"summary"'),
    ],
)
def test_a_wrong_answer_is_sent_back_with_the_reason_and_fixed(wrong, reason):
    model = FakeModel(wrong, answer(("Вежливость", 8), ("Решение вопроса", 6)))
    evaluation = evaluate_transcript(TRANSCRIPT, PROMPT, model)

    assert len(evaluation.scores) == 2
    correction = model.calls[1]
    assert correction[-2] == ("ai", wrong)
    assert correction[-1][0] == "human" and reason in correction[-1][1]


def test_gives_up_after_the_last_attempt():
    model = FakeModel(*["не знаю"] * ATTEMPTS)
    with pytest.raises(AnalysisFailure, match="3 раза подряд вернула неверный ответ: в ответе нет JSON-объекта"):
        evaluate_transcript(TRANSCRIPT, PROMPT, model)
    assert len(model.calls) == ATTEMPTS


def test_nothing_is_asked_without_a_transcript_or_categories():
    model = FakeModel()
    with pytest.raises(AnalysisFailure, match="пустая"):
        evaluate_transcript("  ", PROMPT, model)
    with pytest.raises(AnalysisFailure, match="нет категорий"):
        evaluate_transcript(TRANSCRIPT, PROMPT.model_copy(update={"categories": []}), model)
    assert model.calls == []


def test_json_is_found_in_fences_and_after_thinking():
    assert extract_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert extract_json("<think>{сначала подумаю}</think>\nВот ответ: {\"a\": 1}") == {"a": 1}


def test_transcript_lines_carry_the_time_of_each_phrase():
    document = {
        "text": "Здравствуйте. Цена — 9900 рублей.",
        "utterances": [{"text": "Здравствуйте.", "start": 0.4, "end": 1.2}, {"text": " Цена — 9900 рублей. ", "start": 75.9, "end": 78}],
    }
    assert format_transcript(document) == "[00:00] Здравствуйте.\n[01:15] Цена — 9900 рублей."
    assert format_transcript({"text": " Только текст ", "utterances": []}) == "Только текст"


def test_transcript_lines_name_the_speaker_when_it_is_known():
    document = {
        "utterances": [
            {"text": "Компания «Окна Плюс».", "start": 0.5, "end": 2, "channel": "right", "role": "employee"},
            {"text": "Хочу заказать замер.", "start": 2.4, "end": 4, "channel": "left", "role": "client"},
            {"text": "Алло?", "start": 5, "end": 6, "channel": "mono", "role": "unknown"},
        ],
    }
    assert format_transcript(document) == (
        "[00:00] Сотрудник: Компания «Окна Плюс».\n[00:02] Собеседник: Хочу заказать замер.\n[00:05] Алло?"
    )
