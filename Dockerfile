FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY . .
RUN uv sync --frozen --no-dev
ENV DB_PATH=/data/advisor.db
EXPOSE 8000
CMD ["sh", "-c", ".venv/bin/uvicorn advisor.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
