# Build from the repository root to include the shared, read-only program catalog.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 COOKIE_SECURE=true
WORKDIR /srv
COPY app/server/requirements.txt .
RUN pip install --disable-pip-version-check --no-cache-dir -r requirements.txt && useradd --create-home --uid 10001 shortlist
COPY app/server/*.py app/server/alembic.ini deploy/serve.py ./
COPY app/server/migrations ./migrations
COPY app/server/catalog ./catalog
COPY data/programs.db /catalog/programs.db
USER shortlist
RUN mkdir -p /home/shortlist/monitor && python -c "import catalog; assert catalog.release()==catalog._read('baseline.json')['release'] and all(p.get('monitor') for p in catalog.list_programs()), 'Catalog does not match its report'"
ENV CATALOG_DB=/catalog/programs.db
EXPOSE 8000
CMD ["python", "serve.py", "main:app"]
