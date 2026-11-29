"""Назначение ролей каналам и объединение независимых результатов STT."""

import logging
import os
from pathlib import Path
from typing import Literal, cast

import numpy as np

from audio_decode import ChannelAudioDecoder, PyAVAudioDecoder
from stt.interfaces import (
    AudioChannel, BaseTranscriber, SpeakerRole, TranscriptionResult, TranscriptionSegment,
)

EmployeeChannel = Literal["left", "right"]
ChannelMode = Literal["separate", "mix"]
logger = logging.getLogger("Orchestrator.ChannelRoles")


def has_duplicate_channels(audio: np.ndarray) -> bool:
    """Выявляет стерео с одним разговором в обеих дорожках.

    Проверяется вся запись с ограниченным числом отсчётов. Корреляция не зависит
    от разницы громкости каналов; независимые телефонные дорожки почти не коррелируют.
    """
    if audio.ndim != 2 or audio.shape[1] != 2 or len(audio) < 512:
        return False
    stride = max(1, len(audio) // 500_000)
    sample = audio[::stride]
    left = sample[:, 0].astype(np.float64)
    right = sample[:, 1].astype(np.float64)
    left -= left.mean()
    right -= right.mean()
    left_power = float(np.dot(left, left))
    right_power = float(np.dot(right, right))
    if left_power < 1e-8 or right_power < 1e-8:
        return False
    correlation = float(np.dot(left, right) / np.sqrt(left_power * right_power))
    return correlation >= 0.97


def default_employee_channel() -> EmployeeChannel:
    value = os.getenv("AUDIO_EMPLOYEE_CHANNEL", "right")
    if value not in ("left", "right"):
        raise ValueError("AUDIO_EMPLOYEE_CHANNEL должен быть left или right")
    return cast(EmployeeChannel, value)


def channels_of(audio: np.ndarray) -> list[tuple[AudioChannel, np.ndarray]]:
    """PCM имеет форму (отсчёты, каналы); моно также может быть 1D."""
    if audio.ndim == 1:
        return [("mono", audio)]
    if audio.ndim != 2 or audio.shape[1] not in (1, 2):
        raise ValueError("Ожидается моно или два канала (отсчёты, каналы)")
    if audio.shape[1] == 1:
        return [("mono", audio[:, 0])]
    if has_duplicate_channels(audio):
        logger.info("Каналы содержат один разговор: распознавание как моно")
        return [("mono", audio.mean(axis=1))]
    return [("left", audio[:, 0]), ("right", audio[:, 1])]


def role_for(channel: AudioChannel, employee_channel: EmployeeChannel) -> SpeakerRole:
    if channel in ("mono", "mixed"):
        return "unknown"
    return "employee" if channel == employee_channel else "client"


def label_result(
    result: TranscriptionResult, channel: AudioChannel, employee_channel: EmployeeChannel,
) -> TranscriptionResult:
    role = role_for(channel, employee_channel)
    return result.model_copy(update={
        "segments": [part.model_copy(update={"channel": channel, "role": role}) for part in result.segments],
    })


def merge_results(results: list[TranscriptionResult], duration: float) -> TranscriptionResult:
    """Объединяет транскрипты, не меняя таймкоды и не устраняя пересечения."""
    if not results:
        raise ValueError("Нет результатов транскрибации")
    ordered: list[TranscriptionSegment] = sorted(
        (part for result in results for part in result.segments),
        key=lambda part: (part.start, part.channel != "left", part.end),
    )
    segments = [part.model_copy(update={"id": index}) for index, part in enumerate(ordered)]
    text = " ".join(part.text.strip() for part in segments if part.text.strip())
    if not text:
        text = " ".join(result.text.strip() for result in results if result.text.strip())
    spoken = [result for result in results if result.text.strip() or result.segments]
    language_source = spoken[0] if spoken else results[0]
    return TranscriptionResult(
        text=text,
        language=language_source.language,
        language_probability=min(result.language_probability for result in spoken) if spoken else 0,
        duration=round(duration, 3),
        segments=segments,
    )


class ChannelAwareTranscriber(BaseTranscriber):
    """Адаптер моно STT для файла с разнесёнными по каналам собеседниками."""

    def __init__(
        self, transcriber: BaseTranscriber, *,
        decoder: ChannelAudioDecoder | None = None,
        employee_channel: EmployeeChannel | None = None,
        channel_mode: ChannelMode = "separate",
    ) -> None:
        self.transcriber = transcriber
        self.decoder = decoder or PyAVAudioDecoder()
        self.employee_channel = employee_channel or default_employee_channel()
        self.channel_mode = channel_mode

    @property
    def name(self) -> str:
        return f"channel-aware-{self.transcriber.name}"

    def transcribe(self, audio: str | Path | np.ndarray, **kwargs: object) -> TranscriptionResult:
        if isinstance(audio, (str, Path)):
            samples, sr = self.decoder.decode_channels(Path(audio), 16000)
            if sr != 16000:
                raise ValueError("STT ожидает 16 кГц")
        else:
            samples = audio
        if self.channel_mode == "mix":
            channel: AudioChannel = "mono" if len(channels_of(samples)) == 1 else "mixed"
            mono = samples.mean(axis=1) if samples.ndim == 2 else samples
            return label_result(self.transcriber.transcribe(mono, **kwargs), channel, self.employee_channel)
        tracks = channels_of(samples)
        results = [label_result(self.transcriber.transcribe(track, **kwargs), channel, self.employee_channel)
                   for channel, track in tracks]
        return merge_results(results, len(tracks[0][1]) / 16000)
