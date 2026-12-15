from advisor import config


def test_nebius_key_defaults(monkeypatch):
    for name in ("NEBIUS_MODEL_ID", "NEBIUS_BASE_URL", "LLM_MODEL", "INGEST_MODEL"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("LLM_BASE_URL", "https://other.invalid/v1")
    monkeypatch.setenv("NEBIUS_API_KEY", "test")
    settings = config.load()
    assert settings.llm_enabled
    assert settings.llm_base_url == "https://api.tokenfactory.nebius.com/v1"
    assert settings.llm_model == settings.ingest_model == "openai/gpt-oss-120b"
