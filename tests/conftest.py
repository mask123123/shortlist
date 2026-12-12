import pytest

from advisor import store
from advisor.config import settings


@pytest.fixture(autouse=True)
def fresh_db(tmp_path, monkeypatch):
    store.reset_for_tests(tmp_path / "test.db")
    # Tests never call real services.
    for name in ("llm_api_key", "linq_api_key", "ms_ingest_key"):
        object.__setattr__(settings, name, "")
    yield
