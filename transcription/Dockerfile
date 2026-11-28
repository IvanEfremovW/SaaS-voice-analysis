# One image for both transcription services; docker-compose.yml gives each its command
# (the API with uvicorn, the worker with celery).
FROM python:3.11-slim

WORKDIR /app

# PyTorch for CPU only: the default build from PyPI brings several GB of CUDA libraries.
RUN pip install --no-cache-dir torch torchaudio --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Whisper models are downloaded on first use into this folder (a volume in docker-compose.yml).
ENV HF_HOME=/models
