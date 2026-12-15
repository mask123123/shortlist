"""Validate production settings without contacting any database or remote service."""
import pytest
from railway_predeploy import check_environment


@pytest.mark.parametrize("name,value", [
    ("DATABASE_URL", ""),
    ("DATABASE_URL", "sqlite:///app.db"),
    ("ALLOWED_ORIGINS", "*"),
    ("COOKIE_SECURE", "false"),
    ("ADVISOR_ORIGIN", "http://public.example.com"),
    ("ADVISOR_PUBLIC_URL", "http://advisor.railway.internal:8000"),
    ("WORKSPACE_BRIDGE_KEY", "short"),
    ("AUTH_PROXY_KEY", ""),
    ("AUTH_PROXY_KEY", "k" * 64),
])
def test_railway_settings(monkeypatch, name, value):
    monkeypatch.setenv("DATABASE_URL", "postgresql://db.railway.internal/app")
    monkeypatch.setenv("COOKIE_SECURE", "true")
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://app.example.com")
    monkeypatch.setenv("ADVISOR_PUBLIC_URL", "https://advisor.example.com")
    monkeypatch.setenv("ADVISOR_ORIGIN", "http://advisor.railway.internal:8000")
    monkeypatch.setenv("WORKSPACE_BRIDGE_KEY", "k" * 64)
    monkeypatch.setenv("AUTH_PROXY_KEY", "w" * 64)
    check_environment()
    monkeypatch.setenv(name, value)
    with pytest.raises(SystemExit, match=name):
        check_environment()


def test_worker_requires_postgres_on_railway(monkeypatch):
    import scheduler

    monkeypatch.setenv("RAILWAY_ENVIRONMENT_ID", "test")
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setattr("sys.argv", ["scheduler", "--once"])
    with pytest.raises(SystemExit, match="DATABASE_URL"):
        scheduler.main()
