FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src/advisor ./src/advisor
COPY data/programs.db ./data/programs.db
COPY scripts/linq_subscribe.py ./scripts/linq_subscribe.py
COPY deploy/serve.py ./
RUN uv sync --frozen --no-dev
ENV DB_PATH=/data/advisor.db
EXPOSE 8000
CMD [".venv/bin/python", "serve.py", "advisor.main:app"]
