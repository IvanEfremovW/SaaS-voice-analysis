# Оркестратор обработки звонков (`orchestrator/`)

Пакет `orchestrator/` реализует сквозной конвейер обработки телефонных звонков на основе слабо связанных изолированных компонентов («Чёрные ящики»).

По умолчанию стерео с независимой речью обрабатывается по каналам: `left` — `client`, `right` — `employee`. Каждый канал независимо проходит предобработку и STT; пересекающиеся реплики сохраняются. Если оба канала содержат практически один и тот же разговор, запись распознаётся один раз как моно. Для моно и такого стерео ответ содержит `channel: "mono"`, `role: "unknown"`. Настройка `AUDIO_EMPLOYEE_CHANNEL=left|right` меняет назначение по умолчанию, а `employee_channel` в запросе задания переопределяет его для конкретного звонка. `channel_mode=mix` включает прежнюю обработку одним потоком с ролью `unknown`. Существующие выходной WAV и ответ VAD остаются моно. В `result.segments` и вычисляемом `result.utterances` появились поля `channel` и `role`; сохранённые ранее результаты без этих полей читаются как прежде.

---

## 1. Архитектурная концепция («Чёрные ящики»)

1. **Разделение ответственности модулей:**
   - Модули `audio_preprocessing` (конвертация, шумоподавление, VAD) и `stt` (транскрибация) являются независимыми «чёрными ящиками».
   - Рабочая реализация STT не импортирует `audio_preprocessing` или `vad`; предобработка и VAD не импортируют STT. Предобработка использует VAD через его публичную фабрику.
   - Тесты, генератор примеров и документация могут ссылаться на аудиофайлы и контекст соседних модулей.
2. **Транскрибатор не знает о предобработке:**
   - Интерфейс `BaseTranscriber` принимает стандартный аудиопоток (1D float32 массив или путь к файлу).
   - Если предобработка включена, оркестратор передает в транскрибатор только склеенные участки речи (`speech_only_audio`).
   - Если предобработка выключена, оркестратор передает исходное сырое аудио.
   - Сам `stt` не знает и не должен знать, было ли аудио предварительно очищено или сегментировано.
3. **Восстановление таймкодов на стороне оркестратора:**
   - Пересчет временных меток (`remap_transcription_result`) вынесен из модуля предобработки в оркестратор, так как именно оркестратор связывает хронометраж исходного звонка, границы пауз VAD и сегменты транскрипции.
   - Пересчитываются границы сегментов и отдельных слов. Строки `utterances` учитывают паузы исходной записи.
4. **Совместимые интерфейсы In-Memory и REST API:**
   - Адаптеры `RestPreprocessorClient` и `RestTranscriberClient` позволяют использовать `CallProcessingPipeline` с локальными Python-компонентами и HTTP-сервисами.
   - REST-клиенты передают массивы в WAV PCM_16, что добавляет квантование относительно float32 в памяти. Клиент предобработки также приводит полученное аудио к моно 16 кГц. Побитовая идентичность результатов двух режимов не гарантируется.
   - Таймаут HTTP-запроса к STT настраивается через `RestTranscriberClient(timeout=...)`, по умолчанию 600 секунд.
   - В обоих режимах настраивайте загрузчик и выход предобработки на 16 кГц для массива, передаваемого в STT. HTTP-сервисы дополнительно применяют ограничения размера, длительности и числа одновременных запросов.

---

## 2. Диаграмма потока данных (Data Flow)

```mermaid
flowchart TD
    A["Входящий звонок (ID / File Path)"] --> B["LocalMockAudioLoader"]
    B -->|Стерео: левый и правый отдельно| C["Предобработка / VAD каждой дорожки"]
    B -->|Моно или явный mix| D["Одна дорожка"]
    C --> E["STT каждой дорожки"]
    D --> E
    E --> F["Пересчёт таймкодов и назначение ролей"]
    F --> G["Объединённый TranscriptionResult"]
```

---

## 3. Структура модуля

```text
orchestrator/
├── __init__.py           # Публичные экспорты модуля
├── interfaces.py         # Базовый интерфейс BaseAudioLoader и протоколы сервисов
├── loaders.py            # LocalMockAudioLoader (эмуляция CRM / локального хранилища)
├── rest_clients.py       # HTTP REST-клиенты RestPreprocessorClient и RestTranscriberClient
├── pipeline.py           # CallProcessingPipeline + утилита remap_transcription_result
├── demo.py               # Консольная демонстрация двух режимов для заказчика/техлида
├── README.md             # Документация модуля
└── tests/
    ├── __init__.py
    └── test_orchestrator.py # Тесты изоляции, in-memory конвейера и REST API
```

---

## 4. Примеры использования

Установите зависимости из корневого `requirements.txt` и выполняйте команды и Python-примеры из корня репозитория.

### 4.1. Режим In-Memory (быстрый локальный запуск)

```python
from audio_preprocessing import get_audio_pipeline
from orchestrator import CallProcessingPipeline, LocalMockAudioLoader
from stt import TranscriberConfig, get_transcriber

# 1. Инициализация компонентов
loader = LocalMockAudioLoader(base_dir="audio_preprocessing")
preprocessor = get_audio_pipeline()
transcriber = get_transcriber(config=TranscriberConfig())

# 2. Создание и запуск конвейера
pipeline = CallProcessingPipeline(
    audio_loader=loader,
    preprocessor=preprocessor,
    transcriber=transcriber,
    remap_timestamps=True,
)

result = pipeline.run("input_test_call.mp3")
print("Текст:", result.text)
print("Длительность звонка:", result.duration)
```

### 4.2. Режим микросервисов (через HTTP REST API)

Сначала запустите сервисы по инструкциям [предобработки](../audio_preprocessing/README.md) (порт 8002) и [STT](../stt/README.md) (порт 8001). Клиенты отправляют файлы через multipart-загрузку; общий том для этого примера не требуется. После использования закройте оба клиента методом `close()` или используйте их как контекстные менеджеры.

```python
from orchestrator import (
    CallProcessingPipeline,
    LocalMockAudioLoader,
    RestPreprocessorClient,
    RestTranscriberClient,
)

# Клиенты к распределенным FastAPI микросервисам
preprocessor = RestPreprocessorClient(base_url="http://localhost:8002")
transcriber = RestTranscriberClient(base_url="http://localhost:8001")
loader = LocalMockAudioLoader(base_dir="audio_preprocessing")

pipeline = CallProcessingPipeline(
    audio_loader=loader,
    preprocessor=preprocessor,
    transcriber=transcriber,
    remap_timestamps=True,
)

result = pipeline.run("input_test_call.mp3")
```

---

## 5. Запуск демонстрации и тестов

Запуск консольного демо двух режимов:
```bash
python -m orchestrator.demo
```

Запуск полного набора тестов:
```bash
pytest audio_preprocessing/tests/ stt/tests/ orchestrator/tests/ -v
```

## 6. Асинхронная обработка через Celery и RabbitMQ

Используйте Python 3.11 или новее. Из папки `transcription/` установите зависимости командой
`python -m pip install -r requirements.txt`. RabbitMQ описан в `docker-compose.yml` в корне
репозитория; его настройки для разработки (`.env.dev`) совпадают с `CELERY_BROKER_URL` по умолчанию.

```bash
# из корня репозитория
docker compose --env-file .env.dev -f docker-compose.yml -f docker-compose.dev.yml up -d rabbitmq
```

В двух терминалах с одним Python-окружением запустите API и воркер.

```bash
python -m uvicorn orchestrator.jobs.api:app --host 127.0.0.1 --port 8003
```

```bash
python -m celery -A orchestrator.jobs.worker:app worker --pool=solo --concurrency=1 --loglevel=INFO
```

Запустите API и воркеры с общими путями к SQLite и каталогу входных записей.
Воркера можно запустить после приёма записей. API возвращает HTTP 202 с
`job_id`, `status`, `status_url` и `access_token`. Сохраните токен из ответа на
POST. Для чтения статуса и результата передавайте его как Bearer-токен. Публикация
в RabbitMQ идёт в фоне.

```bash
API=http://127.0.0.1:8003
AUDIO=audio_preprocessing/input_test_call.mp3

# Предобработка, внешний VAD и речевое аудио в Base64.
curl -fsS -F "file=@$AUDIO" -F mode=vad -F vad=webrtc \
  -F include_audio_base64=true "$API/api/v1/jobs"

# Распознавание всего аудио с профилем демо без VAD.
curl -fsS -F "file=@$AUDIO" -F mode=stt -F variant_id=full_audio \
  -F device=cpu "$API/api/v1/jobs"

# Предобработка, внешний Silero VAD, Whisper и исходные таймкоды.
curl -fsS -F "file=@$AUDIO" -F mode=pipeline -F variant_id=vad_5s_beam1 \
  -F device=cpu -F beam_size=4 "$API/api/v1/jobs"

curl -fsS "$API/api/v1/jobs/variants"
curl -fsS -H "Authorization: Bearer $JOB_ACCESS_TOKEN" "$API/api/v1/jobs/$JOB_ID"
```

Задание проходит через состояния `queued`, `running`, `succeeded` или `failed`.
При успехе `result` содержит расшифровку в режимах `stt` и `pipeline`.
Установите `JOB_ID` и `JOB_ACCESS_TOKEN` из полей ответа на выбранный POST.
В режимах `vad` и `pipeline` поле `preprocessing` содержит речевые интервалы
относительно исходного файла, длительности и, по запросу, WAV в Base64.
При ошибке `error` содержит причину.

Запрос без параметров использует полный пайплайн с Silero и Whisper на CPU.
Профиль задаёт параметры модели, встроенного VAD и обработки пропусков. В полном
режиме внешний VAD выделяет речь, а встроенный фильтр Whisper выключен.
Доступны внешние детекторы `silero`, `webrtc` и `energy`. Если в запросе указаны
`language`, `beam_size`, `condition_on_previous_text` или `initial_prompt`,
для Whisper они имеют приоритет над значениями профиля.

Whisper поддерживает `device=cpu` и `device=gpu`. Для GPU требуется CUDA и
совместимая установка CTranslate2. Без CUDA задание завершается с ошибкой.
T-one работает на CPU. Для него установите дополнительные Python-зависимости
командой `python -m pip install -r demo/requirements.txt`.

Для входа по пути задайте на API и воркере `AUDIO_SHARED_ROOT`. На API также
задайте `AUDIO_SHARED_TOKEN` для постановки задания. Ответ содержит отдельный
`access_token` для чтения результата. Сервис сохраняет копию входного файла при постановке
в очередь. Если задан `output_wav_path`, воркер публикует WAV в общем каталоге
без перезаписи существующего файла.

```bash
curl -fsS -H "Authorization: Bearer $AUDIO_SHARED_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"mode":"vad","file_path":"calls/call.mp3","output_wav_path":"speech.wav"}' \
  "$API/api/v1/jobs/by-path"
```

Схема доступна по `/openapi.json`, интерактивная документация — по `/docs`.
В репозитории схема сохранена в [jobs/openapi.yaml](jobs/openapi.yaml).

| Переменная | По умолчанию |
| --- | --- |
| `CELERY_BROKER_URL` | `amqp://transcription:transcription-local@127.0.0.1:5672//` |
| `TRANSCRIPTION_AUDIO_DIR` | `output/jobs/audio` |
| `TRANSCRIPTION_DB_PATH` | `output/jobs/jobs.sqlite3` |
| `TRANSCRIPTION_MAX_JOBS` | 1000 заданий |
| `TRANSCRIPTION_MAX_BYTES` | 2147483648 байт входных файлов, параметров и результатов |
| `TRANSCRIPTION_RETENTION_SECONDS` | 604800 секунд (7 суток) |
| `STT_ENGINE` | `faster-whisper` |
| `STT_MODEL_SIZE` | `large-v3-turbo` |
| `STT_COMPUTE_TYPE` | `int8` для CPU |
| `STT_GPU_COMPUTE_TYPE` | `float16` для заданий с `device=gpu` |
| `DEMO_VARIANTS_CONFIG` | Общий каталог `stt/variants.json` |

Для короткого локального прогона задайте `STT_MODEL_SIZE=tiny` при запуске
API и воркера. При изменении `RABBITMQ_PORT` или `RABBITMQ_PASSWORD` в Compose задайте
тот же адрес и учётные данные в `CELERY_BROKER_URL` для API и воркера.

Воркер продлевает право владения попыткой каждые 20 секунд. Если оно истекает,
API повторно ставит задание в очередь. Сохранение результата проверяет номер
попытки. На обработку даётся до трёх попыток.

Каталог по умолчанию `output/jobs` закрыт правами `0700` на Linux, файл SQLite
создаётся с правами `0600`. При выборе своего пути храните БД в каталоге,
доступном только процессам сервиса.

API удаляет копии входных записей и результаты по истечении срока хранения
с момента завершения. Для заданий, застрявших в очереди, срок отсчитывается
от приёма. Квота действует на всё хранилище, при её превышении POST возвращает
HTTP 507. WAV, опубликованный по `output_wav_path`, находится в каталоге
вызывающей стороны, которая управляет сроком его хранения.

У старых заданий загрузки ещё нет токена, поэтому доступ к их результатам через
API закрыт. Для старых заданий `by-path` действует прежний `AUDIO_SHARED_TOKEN`.

Для проверки контракта и восстановления заданий запустите
`python -m pytest orchestrator/tests/test_jobs.py -q`.

## 7. Задания data_provider

В общей системе (`docker-compose.yml` в корне репозитория) записи и результаты хранит data_provider —
общее хранилище, которое ничего не вызывает само. Задания транскрибации модуль создаёт и ведёт сам
(пакет `orchestrator/tasks/`), SQLite из `jobs/` здесь не используется:

1. Сервис, которому нужна транскрибация (web, позже — импорт из CRM), вызывает
   `POST /api/v1/calls/{call_id}/transcription` → HTTP 202 `{"task_id": ..., "status": "queued"}`.
   Тело необязательно: параметры `JobRequest` (например, `{"variant_id": "vad_5s_beam1"}`).
2. API проверяет параметры, создаёт в data_provider задание `TRANSCRIPTION` с этими параметрами в `metadata`
   и публикует его ID в очередь RabbitMQ. Если очередь недоступна, задание сразу переходит в `FAILED`.
3. Воркер переводит задание в `RUNNING`, скачивает запись звонка из data_provider и выполняет
   полный конвейер (`execute_job`, режим `pipeline`).
4. Результат (`TranscriptionResult` в JSON с полем `task_id`) сохраняется как транскрибация звонка,
   задание переходит в `SUCCEEDED`; при ошибке — в `FAILED` с причиной. Статус звонка data_provider меняет сам.

Пустые параметры — настройки по умолчанию и модель из `STT_MODEL_SIZE`. Если data_provider недоступен,
Celery повторяет задание через 30 секунд.

| Ответ API | Когда |
| --- | --- |
| 400 | Звонка нет в data_provider |
| 409 | У звонка уже есть незавершённое задание |
| 422 | Неверные параметры конвейера |
| 502 | data_provider недоступен |
| 503 | Очередь недоступна |

| Компонент | Команда в Docker |
| --- | --- |
| API | `python -m uvicorn orchestrator.tasks.api:app --host 0.0.0.0 --port 8003` |
| Воркер | `python -m celery -A orchestrator.tasks.worker:app worker --pool=solo --concurrency=1` |

| Переменная | По умолчанию |
| --- | --- |
| `DATA_PROVIDER_URL` | `http://127.0.0.1:8030` |
| `CELERY_BROKER_URL` | `amqp://transcription:transcription-local@127.0.0.1:5672//` |

Проверка: `python -m pytest orchestrator/tests/test_tasks.py -q`.
