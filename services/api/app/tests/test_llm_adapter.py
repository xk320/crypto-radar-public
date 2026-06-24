from app.schemas.analysis import AnalysisResult
from app.services.llm_adapter import LLMAdapter, LLMAdapterConfig


class FakeProvider:
    def __init__(self, *, should_fail: bool = False) -> None:
        self.should_fail = should_fail
        self.calls: list[dict] = []

    def analyze(self, payload: dict) -> dict:
        self.calls.append(payload)
        if self.should_fail:
            raise TimeoutError("provider timeout")
        return {
            "summary": "Provider summary",
            "opportunities": [],
            "risks": [],
            "citations": [],
            "confidence": 0.91,
        }


def test_disabled_provider_uses_deterministic_analyzer() -> None:
    adapter = LLMAdapter(config=LLMAdapterConfig(provider="disabled"))

    result = adapter.analyze([{"id": "ev-1", "quote_text": "airdrop and testnet", "source_url": None}])

    assert isinstance(result, AnalysisResult)
    assert result.model_provider == "disabled"
    assert result.review_status == "ai_only"
    assert {item.opportunity_type for item in result.opportunities} == {"testnet", "airdrop"}


def test_provider_receives_structured_prompt_and_schema_metadata() -> None:
    provider = FakeProvider()
    config = LLMAdapterConfig(provider="openai", model_name="gpt-test", timeout_seconds=12, max_input_chars=50)
    adapter = LLMAdapter(config=config, provider_client=provider)

    result = adapter.analyze([{"id": "ev-1", "quote_text": "x" * 120, "source_url": None}])

    call = provider.calls[0]
    assert call["prompt_version"] == config.prompt_version
    assert call["schema_version"] == config.schema_version
    assert call["timeout_seconds"] == 12
    assert len(call["evidence_text"]) <= 50
    assert result.model_provider == "openai"
    assert result.model_name == "gpt-test"
    assert result.input_hash
    assert result.output_hash


def test_provider_failure_falls_back_to_deterministic_with_lower_confidence() -> None:
    provider = FakeProvider(should_fail=True)
    adapter = LLMAdapter(config=LLMAdapterConfig(provider="openai", model_name="gpt-test"), provider_client=provider)

    result = adapter.analyze([{"id": "ev-1", "quote_text": "KYC and airdrop", "source_url": None}])

    assert result.model_provider == "fallback"
    assert result.model_name == "local-rules"
    assert result.fallback_used is True
    assert result.fallback_reason == "provider_error"
    assert result.provider_error == "TimeoutError"
    assert result.review_status == "ai_only"
    assert result.confidence < 0.7
    assert result.risks[0].risk_type == "kyc"


def test_provider_confidence_is_clamped_to_contract_bounds() -> None:
    provider = FakeProvider()
    adapter = LLMAdapter(config=LLMAdapterConfig(provider="openai", model_name="gpt-test"), provider_client=provider)

    def high_confidence(_: dict) -> dict:
        return {
            "summary": "Provider summary",
            "opportunities": [],
            "risks": [],
            "citations": [],
            "confidence": 999,
        }

    provider.analyze = high_confidence

    result = adapter.analyze([{"id": "ev-1", "quote_text": "testnet", "source_url": None}])

    assert result.confidence == 1.0
