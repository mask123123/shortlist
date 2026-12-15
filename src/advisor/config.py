"""All settings come from environment variables (.env in development)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")
NEBIUS_URL = "https://api.tokenfactory.nebius.com/v1"


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


@dataclass(frozen=True)
class Settings:
    public_url: str
    workspace_url: str
    linq_api_key: str
    linq_webhook_secret: str
    linq_phone: str
    linq_base_url: str
    llm_base_url: str
    llm_api_key: str
    llm_model: str
    ingest_model: str
    llm_timeout: float
    share_key: str
    hash_secret: str
    ms_project_id: str
    ms_project_slug: str
    ms_ingest_key: str
    db_path: Path
    catalog_db: Path
    jobs_token: str

    @property
    def llm_enabled(self) -> bool:
        return bool(self.llm_api_key and self.llm_model)

    @property
    def linq_enabled(self) -> bool:
        return bool(self.linq_api_key)


def _path(value: str) -> Path:
    p = Path(value)
    return p if p.is_absolute() else ROOT / p


def load() -> Settings:
    model = _env("NEBIUS_MODEL_ID") or _env("LLM_MODEL") or "openai/gpt-oss-120b"
    nebius_key = _env("NEBIUS_API_KEY")
    return Settings(
        workspace_url=_env("WORKSPACE_URL").rstrip("/"),
        public_url=_env("PUBLIC_URL", "http://localhost:8000"),
        linq_api_key=_env("LINQ_API_KEY"),
        linq_webhook_secret=_env("LINQ_WEBHOOK_SECRET"),
        linq_phone=_env("LINQ_PHONE"),
        linq_base_url=_env("LINQ_BASE_URL", "https://api.linqapp.com/api/partner/v3"),
        llm_base_url=_env("NEBIUS_BASE_URL") or (not nebius_key and _env("LLM_BASE_URL")) or NEBIUS_URL,
        llm_api_key=nebius_key or _env("LLM_API_KEY"),
        llm_model=model,
        ingest_model=_env("INGEST_MODEL") or model,
        llm_timeout=float(_env("LLM_TIMEOUT_SECONDS", "8")),
        share_key=_env("PROFILE_SHARE_KEY"),
        hash_secret=_env("APP_HASH_SECRET", "dev-only-not-secret"),
        ms_project_id=_env("MS_PROJECT_ID"),
        ms_project_slug=_env("MS_PROJECT_SLUG"),
        ms_ingest_key=_env("MS_INGEST_KEY"),
        db_path=_path(_env("DB_PATH", "./var/advisor.db")),
        catalog_db=_path(_env("CATALOG_DB", "./data/programs.db")),
        jobs_token=_env("JOBS_TOKEN"),
    )


settings = load()
