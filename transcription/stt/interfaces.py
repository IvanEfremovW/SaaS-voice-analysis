"""
Интерфейсы и схемы данных для модуля транскрибации речи (STT).
Соблюдение паттернов Strategy/Adapter и архитектурных стандартов AGENTS.md.
"""

from abc import ABC, abstractmethod
from pathlib import Path
from typing import List, Literal, Protocol, Union
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, computed_field

AudioChannel = Literal["left", "right", "mono", "mixed"]
SpeakerRole = Literal["client", "employee", "unknown"]


class AudioLevelAdapter(Protocol):
    """Подготавливает одну моно дорожку к распознаванию, не меняя её длительность."""

    def prepare(self, audio: np.ndarray) -> np.ndarray: ...


class TranscriptionWord(BaseModel):
    model_config = ConfigDict(frozen=True)

    text: str
    start: float
    end: float
    probability: float


class TranscriptionUtterance(BaseModel):
    model_config = ConfigDict(frozen=True)

    text: str
    start: float
    end: float
    channel: AudioChannel | None = Field(default=None, exclude_if=lambda value: value is None)
    role: SpeakerRole | None = Field(default=None, exclude_if=lambda value: value is None)


class TranscriptionSegment(BaseModel):
    """
    Сегмент транскрибированной речи с временными метками и метаданными качества.
    """
    model_config = ConfigDict(frozen=True)

    id: int = Field(description="Порядковый номер сегмента (0, 1, 2...)")
    start: float = Field(description="Время начала сегмента в секундах (округление до 3 знаков)")
    end: float = Field(description="Время окончания сегмента в секундах (округление до 3 знаков)")
    text: str = Field(description="Очищенный текст сегмента без лишних пробелов")
    avg_logprob: float = Field(description="Средняя лог-вероятность токенов (метрика уверенности)")
    no_speech_prob: float = Field(description="Вероятность отсутствия речи в данном сегменте")
    words: list[TranscriptionWord] = Field(default_factory=list)
    channel: AudioChannel | None = Field(default=None, exclude_if=lambda value: value is None)
    role: SpeakerRole | None = Field(default=None, exclude_if=lambda value: value is None)


def build_utterances(segments: list[TranscriptionSegment]) -> list[TranscriptionUtterance]:
    # Группируем до склейки: одновременные реплики разных каналов не образуют одну фразу.
    spans_by_channel: dict[AudioChannel | None, list[tuple[float, float, str, SpeakerRole | None]]] = {}
    for segment in segments:
        spans_by_channel.setdefault(segment.channel, []).extend(
            (part.start, part.end, part.text, segment.role)
            for part in (segment.words or [segment]) if part.text.strip()
        )
    utterances: list[TranscriptionUtterance] = []
    for channel, spans in spans_by_channel.items():
        spans.sort(key=lambda span: span[0])
        parts: list[str] = []
        start = end = 0.0
        role: SpeakerRole | None = None
        for next_start, next_end, text, next_role in spans:
            text = text.strip()
            gap = next_start - end
            previous = parts[-1].rstrip('»”\"’)]') if parts else ""
            sentence_end = previous.endswith(("!", "?", "…")) or (
                previous.endswith(".") and (text[0].isupper() or gap >= 0.3)
            )
            if parts and (gap >= 0.8 or sentence_end or role != next_role):
                utterances.append(TranscriptionUtterance(
                    start=start, end=end, text=" ".join(parts), channel=channel, role=role,
                ))
                parts = []
            if not parts:
                start, end, role = next_start, next_end, next_role
            end = max(end, next_end)
            parts.append(text)
        if parts:
            utterances.append(TranscriptionUtterance(
                start=start, end=end, text=" ".join(parts), channel=channel, role=role,
            ))
    return sorted(utterances, key=lambda item: (item.start, item.channel or ""))


class TranscriptionResult(BaseModel):
    """
    Итоговый результат транскрибации аудиозаписи.
    """
    model_config = ConfigDict(frozen=True)

    text: str = Field(description="Полный объединенный текст звонка")
    language: str = Field(description="Распознанный язык речи (ISO 639-1 код, например, 'ru')")
    language_probability: float = Field(description="Уверенность модели в определенном языке")
    duration: float = Field(description="Длительность обработанного аудио в секундах")
    segments: List[TranscriptionSegment] = Field(
        default_factory=list,
        description="Список детализированных речевых сегментов"
    )

    @computed_field(description="Строки по паузам и окончаниям фраз на той же шкале времени")
    @property
    def utterances(self) -> list[TranscriptionUtterance]:
        return build_utterances(self.segments)


class BaseTranscriber(ABC):
    """
    Абстрактный базовый интерфейс транскрибатора речи (паттерн Strategy).
    Принимает путь к аудиофайлу (str | Path) или стандартизированный 1D numpy массив (float32, 16kHz).
    """

    @property
    @abstractmethod
    def name(self) -> str:
        """Уникальное имя адаптера транскрибатора."""
        pass

    @abstractmethod
    def transcribe(
        self,
        audio: Union[str, Path, np.ndarray],
        **kwargs
    ) -> TranscriptionResult:
        """
        Транскрибирует аудиофайл или массив в текст с разметкой сегментов.

        :param audio: Путь к файлу (str, Path) или numpy массив (16kHz float32).
        :param kwargs: Дополнительные параметры инференса.
        :return: Валидированный объект TranscriptionResult.
        """
        pass
