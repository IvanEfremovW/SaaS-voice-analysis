"""Проверки ослабления дорожки на входе обоих STT движков."""

from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from stt.config import TranscriberConfig
from stt.level import PassthroughLevelAdapter, RmsAttenuationAdapter, get_audio_level_adapter
from stt.tone_transcriber import ToneTranscriber
from stt.transcriber import FasterWhisperTranscriber


def test_rms_adapter_only_attenuates_and_keeps_source() -> None:
    adapter = RmsAttenuationAdapter(target_rms=0.05)
    loud = np.full(16000, 0.1, dtype=np.float32)
    quiet = np.full(16000, 0.01, dtype=np.float32)

    adjusted = adapter.prepare(loud)

    assert adjusted.dtype == np.float32
    assert np.sqrt(np.mean(adjusted * adjusted)) == pytest.approx(0.05)
    assert np.all(loud == 0.1)
    assert adapter.prepare(quiet) is quiet
    assert adapter.prepare(np.array([], dtype=np.float32)).size == 0


def test_level_strategy_is_configurable(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("STT_LEVEL_ADAPTER", "none")
    assert isinstance(get_audio_level_adapter(), PassthroughLevelAdapter)
    monkeypatch.setenv("STT_LEVEL_ADAPTER", "attenuate")
    monkeypatch.setenv("STT_LEVEL_TARGET_RMS", "0.04")
    adapter = get_audio_level_adapter()
    assert isinstance(adapter, RmsAttenuationAdapter)
    assert adapter.target_rms == 0.04
    monkeypatch.setenv("STT_LEVEL_TARGET_RMS", "0")
    with pytest.raises(ValueError, match="STT_LEVEL_TARGET_RMS"):
        get_audio_level_adapter()


@pytest.mark.parametrize("as_path", [False, True])
def test_whisper_receives_attenuated_pcm(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, as_path: bool,
) -> None:
    seen: list[np.ndarray] = []

    class Model:
        def transcribe(self, audio: np.ndarray, **kwargs: object):
            seen.append(audio)
            return iter(()), SimpleNamespace(duration=1.0, language="ru", language_probability=1.0)

    service = FasterWhisperTranscriber.__new__(FasterWhisperTranscriber)
    service.config = TranscriberConfig(model_size="tiny", device="cpu", compute_type="int8")
    service.level_adapter = RmsAttenuationAdapter(0.05)
    service.model = Model()
    source: Path | np.ndarray = np.full(16000, 0.1, dtype=np.float32)
    if as_path:
        source = tmp_path / "call.wav"
        source.touch()
        monkeypatch.setattr(
            "stt.transcriber.decode_audio",
            lambda path, sampling_rate: np.full(16000, 0.1, dtype=np.float32),
        )

    result = service.transcribe(source, recover_missing_speech=False)

    assert result.duration == 1.0
    assert len(seen) == 1
    assert np.sqrt(np.mean(seen[0] * seen[0])) == pytest.approx(0.05)


def test_tone_receives_attenuated_pcm(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[np.ndarray] = []

    class Pipeline:
        def __init__(self, *args: object) -> None:
            pass

        def forward_offline(self, samples: np.ndarray) -> list[object]:
            seen.append(samples)
            return []

    monkeypatch.setattr("stt.tone_transcriber.StreamingCTCPipeline", Pipeline)
    monkeypatch.setattr(
        "stt.tone_transcriber.decode_audio",
        lambda source, sampling_rate: np.full(16000, 0.1, dtype=np.float32),
    )
    service = ToneTranscriber.__new__(ToneTranscriber)
    service.level_adapter = RmsAttenuationAdapter(0.05)
    service._model = SimpleNamespace(SAMPLE_RATE=16000)

    result = service.transcribe(np.full(16000, 0.1, dtype=np.float32))

    assert result.duration == 1.0
    assert len(seen) == 1
    assert np.mean(seen[0]) == pytest.approx(0.05 * 32768, abs=1)
