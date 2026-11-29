"""Проверки маршрутизации каналов без загрузки ML-моделей."""

from pathlib import Path
from uuid import uuid4

import numpy as np
import soundfile as sf

from audio_decode import PyAVAudioDecoder
from audio_preprocessing.pipeline import AudioPipelineResult
from orchestrator.channel_roles import ChannelAwareTranscriber, has_duplicate_channels
from orchestrator.jobs.execution import execute_job
from orchestrator.jobs.models import JobOptions
from orchestrator.loaders import LocalMockAudioLoader
from orchestrator.pipeline import CallProcessingPipeline
from stt.interfaces import BaseTranscriber, TranscriptionResult, TranscriptionSegment, TranscriptionWord


class SignTranscriber(BaseTranscriber):
    @property
    def name(self) -> str:
        return "sign-test"

    def transcribe(self, audio: str | Path | np.ndarray, **kwargs: object) -> TranscriptionResult:
        assert isinstance(audio, np.ndarray)
        text = "положительный" if float(audio.mean()) > 0 else "отрицательный"
        return TranscriptionResult(
            text=text, language="ru", language_probability=1, duration=len(audio) / 16000,
            segments=[TranscriptionSegment(
                id=0, start=0.1, end=0.4, text=text, avg_logprob=0,
                no_speech_prob=0, words=[TranscriptionWord(
                    text=text, start=0.1, end=0.4, probability=1,
                )],
            )],
        )


def make_audio(path: Path, *, stereo: bool = True) -> None:
    time = np.arange(16000) / 16000
    left = (0.2 + 0.05 * np.sin(2 * np.pi * 200 * time)).astype(np.float32)
    right = (-0.3 + 0.05 * np.sin(2 * np.pi * 300 * time)).astype(np.float32)
    sf.write(path, np.column_stack((left, right)) if stereo else left, 16000)


def test_channel_decoder_and_pipeline_preserve_overlapping_roles(tmp_path: Path) -> None:
    path = tmp_path / "call.wav"
    make_audio(path)
    samples, sr = PyAVAudioDecoder().decode_channels(path, 16000)
    assert samples.shape == (16000, 2)
    assert sr == 16000
    assert samples[:, 0].mean() > 0 and samples[:, 1].mean() < 0
    assert not has_duplicate_channels(samples)

    result = CallProcessingPipeline(LocalMockAudioLoader(), SignTranscriber()).run(path)
    assert [(part.channel, part.role, part.text) for part in result.segments] == [
        ("left", "client", "положительный"),
        ("right", "employee", "отрицательный"),
    ]
    assert [(part.channel, part.role) for part in result.utterances] == [
        ("left", "client"), ("right", "employee"),
    ]
    assert result.utterances[0].start == result.utterances[1].start == 0.1
    assert result.model_dump(mode="json")["utterances"][1]["role"] == "employee"

    swapped = CallProcessingPipeline(
        LocalMockAudioLoader(), SignTranscriber(), employee_channel="left",
    ).run(path)
    assert [part.role for part in swapped.segments] == ["employee", "client"]


def test_mono_and_explicit_mix(tmp_path: Path) -> None:
    mono = tmp_path / "mono.wav"
    stereo = tmp_path / "stereo.wav"
    make_audio(mono, stereo=False)
    make_audio(stereo)
    service = ChannelAwareTranscriber(SignTranscriber())
    assert [(part.channel, part.role) for part in service.transcribe(mono).segments] == [
        ("mono", "unknown"),
    ]
    mixed = CallProcessingPipeline(
        LocalMockAudioLoader(), SignTranscriber(), channel_mode="mix",
    ).run(stereo)
    assert [(part.channel, part.role) for part in mixed.segments] == [
        ("mixed", "unknown"),
    ]
    old_result = TranscriptionResult.model_validate({
        "text": "старый", "language": "ru", "language_probability": 1,
        "duration": 1, "segments": [],
    })
    assert old_result.segments == []
    assert old_result.model_dump()["utterances"] == []


def test_job_remaps_each_channel_independently(tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "call.wav"
    make_audio(path)

    class FakePreprocessor:
        def process_detailed(self, audio: np.ndarray, sr: int) -> AudioPipelineResult:
            assert sr == 16000
            return AudioPipelineResult(
                speech_only_audio=audio[3200:9600],
                speech_segments=[{"start": 0.2, "end": 0.6}],
                sample_rate=16000, original_duration=1,
                speech_duration=0.4, retention_pct=40,
            )

    monkeypatch.setattr("orchestrator.jobs.execution.get_preprocessor", lambda _: FakePreprocessor())
    monkeypatch.setattr("orchestrator.jobs.execution.get_job_transcriber", lambda *args: SignTranscriber())
    output = execute_job(uuid4(), path, JobOptions(mode="pipeline"))
    assert output.result is not None and output.preprocessing is not None
    assert [(part.channel, part.role, part.start, part.end) for part in output.result.segments] == [
        ("left", "client", 0.3, 0.6),
        ("right", "employee", 0.3, 0.6),
    ]
    assert output.preprocessing.speech_segments[0].start == 0.2


def test_job_mono_keeps_unknown_role(tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "mono.wav"
    make_audio(path, stereo=False)
    monkeypatch.setattr("orchestrator.jobs.execution.get_job_transcriber", lambda *args: SignTranscriber())
    output = execute_job(uuid4(), path, JobOptions(mode="stt"))
    assert output.result is not None
    assert [(part.channel, part.role) for part in output.result.segments] == [
        ("mono", "unknown"),
    ]


def test_stereo_with_same_conversation_is_transcribed_once(tmp_path: Path, monkeypatch) -> None:
    """Два почти одинаковых канала не должны удваивать каждую реплику."""
    rng = np.random.default_rng(42)
    common = rng.normal(0, 0.1, 32000).astype(np.float32)
    right = common + rng.normal(0, 0.02, 32000).astype(np.float32)
    path = tmp_path / "dual-mono.wav"
    sf.write(path, np.column_stack((common, right)), 16000)

    direct = ChannelAwareTranscriber(SignTranscriber()).transcribe(path)
    assert [(part.channel, part.role) for part in direct.segments] == [("mono", "unknown")]

    piped = CallProcessingPipeline(LocalMockAudioLoader(), SignTranscriber()).run(path)
    assert [(part.channel, part.role) for part in piped.segments] == [("mono", "unknown")]

    monkeypatch.setattr("orchestrator.jobs.execution.get_job_transcriber", lambda *args: SignTranscriber())
    job = execute_job(uuid4(), path, JobOptions(mode="stt"))
    assert job.result is not None
    assert [(part.channel, part.role) for part in job.result.segments] == [("mono", "unknown")]
