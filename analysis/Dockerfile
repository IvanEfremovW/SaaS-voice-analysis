# One image for both analysis services; docker-compose.yml gives each its command
# (the API with uvicorn, the worker with celery).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./

EXPOSE 8004
CMD ["python", "-m", "uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8004"]
