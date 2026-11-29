"""Заменяемые адаптеры уровня моно аудио перед STT."""

import logging
import os
from dataclasses import dataclass

import numpy as np

from .interfaces import AudioLevelAdapter

logger = logging.getLogger(__name__)
DEFAULT_TARGET_RMS = 0.05


@dataclass(frozen=True)
class RmsAttenuationAdapter:
    """Ослабляет громкую дорожку до целевого RMS, тихую оставляет без изменений."""

    target_rms: float = DEFAULT_TARGET_RMS

    def __post_init__(self) -> None:
        if not np.isfinite(self.target_rms) or not 0 < self.target_rms <= 1:
            raise ValueError("STT_LEVEL_TARGET_RMS должен быть больше 0 и не больше 1")

    def prepare(self, audio: np.ndarray) -> np.ndarray:
        if audio.ndim != 1:
            raise ValueError("Адаптер уровня ожидает одну моно дорожку")
        if not audio.size:
            return audio
        if not np.isfinite(audio).all():
            raise ValueError("Аудио содержит нечисловые или бесконечные отсчёты")
        rms = float(np.sqrt(np.mean(np.square(audio, dtype=np.float32), dtype=np.float64)))
        if rms <= self.target_rms:
            return audio
        gain = self.target_rms / rms
        logger.info("Ослабление входа STT: RMS %.4f → %.4f, gain %.3f", rms, self.target_rms, gain)
        return (audio * gain).astype(np.float32)


class PassthroughLevelAdapter:
    """Оставляет уровень без изменений для сравнения и обратной совместимости."""

    def prepare(self, audio: np.ndarray) -> np.ndarray:
        return audio


def get_audio_level_adapter() -> AudioLevelAdapter:
    """Выбирает стратегию по окружению при создании STT адаптера."""
    mode = os.getenv("STT_LEVEL_ADAPTER", "attenuate").strip().lower()
    if mode == "none":
        return PassthroughLevelAdapter()
    if mode == "attenuate":
        try:
            target = float(os.getenv("STT_LEVEL_TARGET_RMS", str(DEFAULT_TARGET_RMS)))
        except ValueError as error:
            raise ValueError("STT_LEVEL_TARGET_RMS должен быть числом") from error
        return RmsAttenuationAdapter(target)
    raise ValueError("STT_LEVEL_ADAPTER должен быть attenuate или none")
