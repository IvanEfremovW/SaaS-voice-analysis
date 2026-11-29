# Модуль транскрибации речи (Speech-to-Text, STT)

Модуль `stt/` реализует компонент автоматического перевода аудиозаписей телефонных звонков в структурированный текст с разбивкой по репликам и таймкодам. Является связующим звеном между модулями предобработки/детекции голоса (`audio_preprocessing/`, `vad/`) и модулем аналитической оценки звонков языковой моделью (`LLM Qwen`).

---

## 1. Архитектура и принципы проектирования

- **Паттерн Strategy / Adapter:** Модуль изолирован за абстрактным интерфейсом `BaseTranscriber`. Текущая реализация `FasterWhisperTranscriber` использует высокоэффективный инференс-движок `CTranslate2`. Архитектура позволяет подключить внешние API (например, Sber SaluteSpeech, GigaChat API) или другие локальные модели без модификации вызывающего кода.
- **Строгая типизация (Pydantic v2):** Все контракты данных (`TranscriptionResult`, `TranscriptionSegment`, `TranscriberConfig`) валидируются моделями Pydantic v2 с поддержкой сериализации в JSON (`model_dump()`, `model_dump_json()`).

- **Graceful Hardware Fallback:** Проверка доступности GPU осуществляется нативно через `ctranslate2.get_cuda_device_count() > 0` без тяжеловесной зависимости от PyTorch. При запросе CUDA без доступных GPU используется `cpu` с `int8`. Для `cpu` и `auto` на CPU тип `float16` заменяется на `int8`; другие явно заданные типы вычислений сохраняются.
- **Универсальный вход:** Поддерживается передача как строковых путей (`str`) и объектов `pathlib.Path`, так и массивов `numpy.ndarray` (float32, 16 kHz Mono).

В результате оркестратора `segments` и `utterances` также содержат `channel` (`left`, `right`, `mono`, `mixed`) и `role` (`client`, `employee`, `unknown`). Самостоятельный STT-сервис принимает одну дорожку и не назначает роли; разделение стерео выполняет оркестратор.

---

## 2. Структура модуля

```text
stt/
├── __init__.py                 # Публичный экспорт: get_transcriber, модели DTO, BaseTranscriber
├── api.py                      # HTTP REST API сервис (FastAPI) с DI и валидацией
├── interfaces.py               # Абстрактный интерфейс BaseTranscriber и Pydantic-схемы
├── coverage.py                 # Поиск речевых интервалов без распознанных слов
├── transcriber.py              # Реализация FasterWhisperTranscriber (CTranslate2)
├── config.py                   # Pydantic-конфигурация модели TranscriberConfig
├── openapi.yaml                # Актуальная спецификация OpenAPI 3.1 REST API
├── generate_samples.py         # Скрипт генерации артефакта качества на реальных данных
├── transcription_samples.json  # Артефакт качества транскрибации (DoD №2)
├── requirements.txt            # Изолированные зависимости модуля
├── README.md                   # Документация API и примеры использования
└── tests/
    ├── __init__.py
    ├── test_transcriber.py     # Интеграционные тесты DoD на 3 реальных аудиофайлах
    └── test_api.py             # Тесты эндпоинтов REST API, кодов ошибок и схемы OpenAPI
```

---

## 3. Спецификация API и схемы данных

### 3.1. `TranscriberConfig`
Параметры инициализации и инференса модели:

| Поле | Тип | По умолчанию | Описание |
| :--- | :--- | :--- | :--- |
| `model_size` | `str` | `"large-v3-turbo"` | Имя модели Whisper (`tiny`, `base`, `small`, `medium`, `large-v3`, `large-v3-turbo`) |
| `device` | `"cuda" \| "cpu" \| "auto"` | `"cuda"` | Вычислительное устройство (с автопереключением на CPU) |
| `device_index`| `int` | `0` | Индекс целевой видеокарты |
| `compute_type`| `str` | `"float16"` | Тип квантования (`float16`, `int8`, `float32`, `int8_float16`) |
| `language` | `Optional[str]` | `"ru"` | Двухбуквенный языковой код ISO или `None` для автодетекции |
| `beam_size` | `int` | `5` | Размер лучевого поиска (beam search) |
| `vad_filter` | `bool` | `False` | Внутренний VAD Whisper (`False`, т.к. используется модуль `vad/`) |
| `condition_on_previous_text` | `bool` | `False` | Защита от зацикливания и галлюцинаций на паузах |
| `initial_prompt` | `Optional[str]` | `None` | Начальный контекст/глоссарий для повышения точности терминов |
| `word_timestamps` | `bool` | `True` | Возвращать таймкоды отдельных слов |
| `recover_missing_speech` | `bool` | `True` | Повторно распознавать речь в промежутках между словами |

Встроенный детектор голоса ищет промежутки от трёх секунд, где есть речь без распознанных слов. Адаптер повторно распознаёт до 20 таких участков за запрос, берёт до четырёх секунд контекста по краям и добавляет слова внутри пропуска. Повторный проход требует таймкодов слов и доступен для полного аудиофайла или PCM-массива.

---

### 3.2. Схемы DTO (Выходные данные)

#### `TranscriptionSegment`
Речевой фрагмент с таймкодами и оценкой уверенности:
```python
class TranscriptionSegment(BaseModel):
    id: int               # Порядковый номер сегмента (0, 1, 2...)
    start: float          # Время начала сегмента в секундах (округлено до 3 знаков)
    end: float            # Время окончания сегмента в секундах (округлено до 3 знаков)
    text: str             # Очищенный текст сегмента
    avg_logprob: float    # Средняя лог-вероятность токенов (уверенность)
    no_speech_prob: float # Вероятность отсутствия речи
    words: list[TranscriptionWord]
```

#### `TranscriptionResult`
Итоговый объект распознанной записи:
```python
class TranscriptionResult(BaseModel):
    text: str                             # Полный собранный текст звонка
    language: str                         # Распознанный язык (например, 'ru')
    language_probability: float           # Уверенность модели в языке (0.0 - 1.0)
    duration: float                       # Длительность аудиозаписи в секундах
    segments: list[TranscriptionSegment]  # Список всех сегментов
```

Каждый элемент `words` содержит `text`, `start`, `end` и `probability`. Вычисляемое поле `utterances` содержит готовые строки с `text`, `start` и `end`. Они собираются по паузам и окончаниям фраз. Таймкоды отсчитываются от начала аудио, поданного в STT. После предобработки оркестратор переводит их на шкалу исходной записи.

---

## 4. Примеры использования

Все команды и Python-примеры выполняются из корня репозитория. Зависимости STT устанавливаются из `stt/requirements.txt`; для интеграции с VAD используйте корневой `requirements.txt`.

### Вариант А: Транскрибация по пути к файлу (`str` или `Path`)

```python
from pathlib import Path
from stt import get_transcriber, TranscriberConfig

# 1. Создаем транскрибатор через фабрику
config = TranscriberConfig(device="cuda")
transcriber = get_transcriber(engine="faster-whisper", config=config)

# 2. Вызываем транскрибацию по пути к аудио
audio_path = Path("samples/test_call_youtube.mp3")
result = transcriber.transcribe(audio_path)

print(f"Язык: {result.language} (вероятность: {result.language_probability})")
print(f"Длительность: {result.duration:.2f} сек.")
print(f"Полный текст: {result.text}\n")

# Итерация по сегментам
for seg in result.segments:
    print(f"[{seg.start:.2f}s -> {seg.end:.2f}s] {seg.text}")
```

---

### Вариант Б: Передача `np.ndarray` напрямую из модуля `vad/`

Интеграция со склеенным голосовым потоком после детекции голосовой активности. Массив для STT должен быть моно с частотой 16 кГц: Silero сохраняет частоту входа, а `transcribe(np.ndarray)` не выполняет ресемплинг. Для этого примера нужны зависимости из корневого `requirements.txt`.

```python
import librosa
from vad import SileroVADAdapter
from stt import get_transcriber

# 1. Загрузка исходного аудио и фильтрация пауз через VAD
raw_audio, sr = librosa.load(
    "audio_preprocessing/input_test_call.mp3", sr=16000, mono=True, dtype="float32"
)
vad = SileroVADAdapter()
speech_only_audio, speech_segments = vad.process(raw_audio, sr=sr)

# 2. Транскрибация чистого речевого потока (1D float32 np.ndarray)
transcriber = get_transcriber()
result = transcriber.transcribe(speech_only_audio)

print(f"Распознано слов: {len(result.text.split())}")
print(f"Текст после VAD: {result.text}")
```

---

## 5. Запуск HTTP REST API (FastAPI)

Микросервис STT предоставляет REST API для интеграции с другими сервисами платформы (бэкендом на Node.js и воркерами очередей).

### 5.1. Команда запуска сервера

```bash
uvicorn stt.api:app --host 0.0.0.0 --port 8001
```

- **Интерактивная документация Swagger UI:** [http://localhost:8001/docs](http://localhost:8001/docs)
- **Альтернативная документация ReDoc:** [http://localhost:8001/redoc](http://localhost:8001/redoc)
- **Файл спецификации OpenAPI:** [openapi.yaml](openapi.yaml)

### 5.2. Конфигурация через переменные окружения

| Переменная | По умолчанию | Описание |
| :--- | :--- | :--- |
| `STT_ENGINE` | `"faster-whisper"` | Идентификатор движка транскрибации |
| `STT_MODEL_SIZE` | `"large-v3-turbo"` | Имя модели Whisper (`tiny`, `base`, `small`, `medium`, `large-v3`, `large-v3-turbo`) |
| `STT_DEVICE` | `"cuda"` | Вычислительное устройство (`cuda`, `cpu`, `auto`) |
| `STT_COMPUTE_TYPE` | `"float16"` | Тип квантования (`float16`, `int8`, `float32`) |
| `STT_LEVEL_ADAPTER` | `"attenuate"` | Подготовка уровня перед STT: `attenuate` или `none` |
| `STT_LEVEL_TARGET_RMS` | `"0.05"` | Максимальный RMS одной дорожки при `attenuate` (0 < значение ≤ 1) |

Адаптер измеряет RMS каждой моно дорожки на входе Whisper или T-one. Если уровень выше порога, он ослабляет сигнал до заданного RMS; тихую дорожку не усиливает. Это работает для PCM и файлов, в прямом STT API и в оркестраторе, включая раздельные каналы. Настройки считываются при создании экземпляра STT; после изменения переменных окружения сервис нужно перезапустить. Для сравнения с прежним поведением задайте `STT_LEVEL_ADAPTER=none`.

### 5.3. Примеры запросов (cURL)

#### Проверка состояния сервиса (`GET /api/v1/health`):
```bash
curl -X GET "http://localhost:8001/api/v1/health" \
  -H "Accept: application/json"
```

Пример ответа:
```json
{
  "status": "ok",
  "engine": "faster-whisper-large-v3-turbo",
  "model_size": "large-v3-turbo",
  "device": "cuda",
  "compute_type": "float16"
}
```

#### Загрузка и транскрибация аудиофайла (`POST /api/v1/transcribe`):
```bash
curl -X POST "http://localhost:8001/api/v1/transcribe" \
  -F "file=@audio_preprocessing/input_test_call.mp3;type=audio/mpeg" \
  -F "language=ru" \
  -F "beam_size=5" \
  -F "vad_filter=true"
```

Пример ответа:
```json
{
  "text": "Здравствуйте!",
  "language": "ru",
  "language_probability": 0.985,
  "duration": 48.72,
  "segments": [
    {
      "id": 0,
      "start": 0.0,
      "end": 2.14,
      "text": "Здравствуйте!",
      "avg_logprob": -0.28,
      "no_speech_prob": 0.02,
      "words": [{"text": "Здравствуйте!", "start": 0.0, "end": 2.14, "probability": 0.94}]
    }
  ],
  "utterances": [{"text": "Здравствуйте!", "start": 0.0, "end": 2.14}]
}
```

#### Транскрибация по локальному пути к файлу (`POST /api/v1/transcribe/by-path`):

Маршрут по пути включается переменными `AUDIO_SHARED_ROOT` и `AUDIO_SHARED_TOKEN`.
Укажите выделенный каталог, в котором могут писать только доверенные процессы,
и передавайте токен через заголовок Authorization. Пути должны оставаться
внутри этого каталога. Лимит тела POST-запроса составляет 32 МиБ. Одновременно обрабатываются
до двух POST-запросов на процесс, остальные получают HTTP 503. Перед обработкой
поток проверяется по фактическому декодированному объёму. Пределы составляют
30 минут и 64 млн отсчётов суммарно по каналам, превышение возвращает HTTP 413.
Используется воркерами внутри единой сети/Docker-контейнеров с общим томом:
```bash
curl -X POST "http://localhost:8001/api/v1/transcribe/by-path" \
  -H "Authorization: Bearer $AUDIO_SHARED_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "file_path": "/data/audio/input_test_call.mp3",
    "language": "ru",
    "beam_size": 5,
    "vad_filter": false
  }'
```

---

## 6. Запуск тестов и валидация качества

```bash
# Запуск полного набора модульных и интеграционных тестов (Core + REST API):
pytest stt/tests/ -v

# Запуск только тестов REST API:
pytest stt/tests/test_api.py -v

# Генерация артефакта качества на модели по умолчанию (stt/transcription_samples.json):
python -m stt.generate_samples
```
