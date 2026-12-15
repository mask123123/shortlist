FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --disable-pip-version-check --no-cache-dir -r requirements.txt && useradd --create-home --uid 10001 shortlist
COPY *.py alembic.ini ./
COPY migrations ./migrations
COPY catalog ./catalog
USER shortlist
RUN mkdir -p /home/shortlist/monitor && python -c "import catalog; assert catalog.release()==catalog._read('baseline.json')['release'] and all(p.get('monitor') for p in catalog.list_programs()), 'Catalog does not match its report'"
EXPOSE 8000
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000","--no-access-log"]
